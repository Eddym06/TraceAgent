/**
 * Model-facing `run_chain`: several shell commands in one call, each with a rule for when it
 * runs, independent ones side by side, and one short report. Every step is dispatched as a
 * nested call of the deployment's own `bash` or `pwsh` tool, so the sandbox, approvals, hooks,
 * checkpoints, and output spilling that guard a single command guard each step the same way.
 * @module @eddym06/traceagent-tool-run-chain
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { HarnessError, ToolCallId } from '@eddym06/traceagent-llm'
import { defineTool, TOOL_ABORTED } from '@eddym06/traceagent-tools'
import type { ToolExecution, ToolExecutionResult } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-system-prompt'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { groupSteps, shouldRun, stepLine, summaryLine, trimOutput } from './chain.ts'
import type { ChainStep, StepOutcome } from './chain.ts'
import { formatGitStatus, parsePorcelainV2 } from './git.ts'
import type { ShellKind } from './git.ts'
import { RECIPES, commitSteps, gitStatusSteps, verifySteps } from './recipes.ts'
import type { RecipeName, RootReader } from './recipes.ts'

export { groupSteps, shouldRun, trimOutput } from './chain.ts'
export type { ChainStep, StepOutcome, StepRule } from './chain.ts'
export { formatGitStatus, parsePorcelainV2, quoteArg } from './git.ts'
export type { GitStatus, ShellKind } from './git.ts'
export { RECIPES, commitSteps, gitStatusSteps, verifySteps } from './recipes.ts'

export const name = 'tool-run-chain'
export const inject = ['tools', 'systemPrompt']

/** Configuration for `run_chain`. */
export interface Config {
  /** The shell tool each step runs through; `auto` takes `bash` when it is registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /** The most steps one call may hold. */
  maxSteps?: number
  /**
   * Time limit for a step that sets none, in milliseconds. Keep it at or under the shell tool's
   * move-to-background wait so a step never turns into a background job.
   */
  stepTimeoutMs?: number
  /** Most output lines shown for a step that passed. */
  passedOutputLines?: number
  /** Most output lines shown for a step that failed. */
  failedOutputLines?: number
  /** Most paths listed per group in a `git_status` report. */
  maxListedPaths?: number
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  maxSteps: z.number().min(1).default(20),
  stepTimeoutMs: z.number().min(1).default(120_000),
  passedOutputLines: z.number().min(0).default(12),
  failedOutputLines: z.number().min(1).default(60),
  maxListedPaths: z.number().min(1).default(40),
})

/** The arguments the model passes. */
export interface RunChainArgs {
  readonly steps?: readonly ChainStep[]
  readonly recipe?: RecipeName
  readonly message?: string
  readonly paths?: readonly string[]
  readonly workdir?: string
}

/** One step as the result value carries it. */
export interface StepValue {
  index: number
  command: string
  status: 'passed' | 'failed' | 'skipped'
  exitCode: number | null
  durationMs: number
  output: string
  note?: string
}

/** The result value. */
export interface RunChainValue {
  recipe?: RecipeName
  shell: ShellKind
  summary: string
  steps: StepValue[]
  report?: string
}

const RULES = ['success', 'failure', 'always'] as const

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 * @param maxSteps - the step limit.
 */
export function validateRunChainArgs(args: RunChainArgs, maxSteps: number): void {
  const hasSteps = args.steps !== undefined
  if (hasSteps === (args.recipe !== undefined)) throw new Error('pass either steps or recipe, not both and not neither')
  const recipe: unknown = args.recipe
  if (recipe !== undefined && !(RECIPES as readonly unknown[]).includes(recipe)) {
    throw new Error(`unknown recipe ${JSON.stringify(recipe)}; use ${RECIPES.join(', ')}`)
  }
  if (args.recipe === 'commit' && (typeof args.message !== 'string' || args.message.trim().length === 0)) {
    throw new Error('the commit recipe needs a non-empty message')
  }
  if (args.paths !== undefined && (!Array.isArray(args.paths) || args.paths.some(path => typeof path !== 'string' || path.length === 0))) {
    throw new Error('paths must be a list of non-empty paths')
  }
  if (!hasSteps) return
  const steps: unknown = args.steps
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('steps needs at least one command')
  if (steps.length > maxSteps) throw new Error(`steps holds ${String(steps.length)} commands; the limit is ${String(maxSteps)}`)
  ;(steps as unknown[]).forEach((raw, index) => {
    const step = raw as { command?: unknown; run?: unknown; timeoutMs?: unknown }
    const label = `step ${String(index + 1)}`
    if (typeof step.command !== 'string' || step.command.trim().length === 0) throw new Error(`${label} needs a non-empty command`)
    if (step.run !== undefined && !(RULES as readonly unknown[]).includes(step.run)) throw new Error(`${label}: run must be ${RULES.join(', ')}`)
    if (step.timeoutMs !== undefined && (typeof step.timeoutMs !== 'number' || !Number.isFinite(step.timeoutMs) || step.timeoutMs <= 0)) {
      throw new Error(`${label}: timeoutMs must be a positive number`)
    }
  })
}

/** What the nested shell call reported, reduced to what the chain needs. */
interface ShellAnswer {
  readonly failed: boolean
  readonly exitCode: number | null
  readonly output: string
  readonly note?: string
}

interface ForegroundValue {
  kind: 'foreground'
  exitCode: number | null
  timedOut: boolean
  stdout: { text: string; spillPath?: string }
  stderr: { text: string; spillPath?: string }
  sandbox?: { mode: string; denied: boolean }
}

/**
 * Read a nested shell call's result.
 * @param result - the nested call's result.
 * @returns the step's answer.
 */
export function readShellResult(result: ToolExecutionResult): ShellAnswer {
  if (result.isError) return { failed: true, exitCode: null, output: '', note: result.error.message }
  const value = result.value as unknown as ForegroundValue | { kind: 'background'; jobId: string }
  if (value.kind === 'background') {
    return { failed: true, exitCode: null, output: '', note: `it moved to the background as job ${value.jobId}; read it with job_output` }
  }
  const output = [value.stdout.text, value.stderr.text].map(text => text.trimEnd()).filter(text => text.length > 0).join('\n')
  const notes: string[] = []
  if (value.timedOut) notes.push('it timed out')
  if (value.sandbox?.denied === true) notes.push(`the sandbox denied file access under ${value.sandbox.mode} mode`)
  const spill = value.stdout.spillPath ?? value.stderr.spillPath
  if (spill !== undefined) notes.push(`full output in ${spill}`)
  return {
    failed: value.exitCode !== 0,
    exitCode: value.exitCode,
    output,
    ...notes.length > 0 ? { note: notes.join('; ') } : {},
  }
}

/**
 * The model-facing text of a chain result.
 * @param value - the result.
 * @param settings - output budgets.
 * @returns the text.
 */
export function formatRunChain(value: RunChainValue, settings: { passedOutputLines: number; failedOutputLines: number }): string {
  const parts = [[value.summary, ...value.steps.map(stepLine)].join('\n')]
  if (value.report !== undefined) parts.push(value.report)
  for (const step of value.steps) {
    if (step.status === 'skipped') continue
    const budget = step.status === 'failed' ? settings.failedOutputLines : settings.passedOutputLines
    // A recipe report already says what its passing steps printed.
    if (step.status === 'passed' && (value.report !== undefined || budget === 0)) continue
    if (step.output.length === 0 && step.note === undefined) continue
    const header = `--- ${String(step.index + 1)}. ${step.command}${step.exitCode === null || step.exitCode === 0 ? '' : ` (exit ${String(step.exitCode)})`}`
    const body = step.output.length === 0 ? [] : [trimOutput(step.output, budget)]
    parts.push([header, ...body, ...step.note === undefined ? [] : [`(${step.note})`]].join('\n'))
  }
  return parts.join('\n\n')
}

/** The report a recipe adds on top of the step list. */
function recipeReport(recipe: RecipeName | undefined, outcomes: readonly StepOutcome[], maxListedPaths: number): string | undefined {
  const first = outcomes[0]
  if (recipe === 'git_status' && first?.status === 'passed') {
    const second = outcomes[1]
    const last = second?.status === 'passed' ? `\nLast commit: ${second.output.trim().replace('\t', ' ')}` : ''
    return formatGitStatus(parsePorcelainV2(first.output), maxListedPaths) + last
  }
  if (recipe === 'commit') {
    const shown = outcomes.find(outcome => outcome.command.startsWith('git log -1'))
    if (shown?.status !== 'passed') return undefined
    const [hash, subject] = shown.output.trim().split('\t')
    const stat = outcomes.find(outcome => outcome.command.startsWith('git show --stat'))
    const files = stat?.status === 'passed' ? `\n${stat.output.trim()}` : ''
    return `Committed ${String(hash).slice(0, 12)} ${String(subject)}${files}`
  }
  return undefined
}

const SECTION = [
  'Use run_chain instead of several bash or pwsh calls when you would run commands one after another or check several things at once.',
  'Each step has a rule: run "success" (the default) runs it only if no earlier step failed, "failure" only if one did, "always" either way;',
  'parallel: true starts a step together with the one before it, for independent commands such as a type check and a lint.',
  'The result is one summary line, one line per step, and the trimmed output of each step that failed, with its error lines kept.',
  'Recipes: git_status gives branch, upstream, and staged, unstaged, untracked, and conflicted files as a short list;',
  'verify runs the project\'s own type check, lint, and tests from its manifests; commit (message, optional paths to stage) commits and reports the hash and files.',
  'Every step goes through the same sandbox and approvals as a single shell command; a step that needs wider access is retried alone with that shell tool.',
].join(' ')

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:run_chain',
    order: ctx.systemPrompt.getSectionOrder('TOOL_BASH'),
    text: SECTION,
  })

  const shellFor = (exec: ToolExecution): ShellKind => {
    if (settings.shell !== 'auto') return settings.shell
    return ctx.tools.get('bash', exec.agent) === undefined ? 'pwsh' : 'bash'
  }

  const rootReader = async (exec: ToolExecution): Promise<RootReader> => {
    const fs = ctx.get('fs')
    if (fs === undefined) throw new Error('the verify recipe needs the file system service to read the project manifests')
    const sessionCwd = exec.agent?.session.header.cwd
    const sessionId = exec.agent?.session.id
    const isolated = sessionId === undefined
      ? undefined
      : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), sessionId, sessionCwd)
    const root = await fs.resolve(isolated ?? (sessionCwd === undefined || sessionCwd.length === 0 ? '.' : sessionCwd), { signal: exec.signal })
    const cwd = fs.processPath(root)
    return async (file) => {
      const target = await fs.resolve(file, { cwd, signal: exec.signal })
      const info = await fs.stat(target, exec.signal)
      return info?.type === 'file' ? await fs.readText(target, exec.signal) : undefined
    }
  }

  ctx.tools.register(defineTool({
    name: 'run_chain',
    description: 'Run several shell commands in one call, each with a rule for when it runs (success, failure, always), independent ones in parallel, and get one summary with the trimmed output of failures. Recipes: git_status, verify, commit.',
    parameters: {
      steps: {
        type: 'array',
        description: 'The commands, in order. Leave out when using a recipe.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            command: { type: 'string', required: true, description: 'The command, in the shell the session uses (bash, or PowerShell on Windows).' },
            description: { type: 'string', description: 'What the step does, in a few words.' },
            run: { type: 'string', enum: [...RULES], description: 'success (default): only if no earlier step failed; failure: only if one did; always: either way.' },
            parallel: { type: 'boolean', description: 'Start together with the step before it.' },
            workdir: { type: 'string', description: 'Working directory for this step; relative to the workspace.' },
            timeoutMs: { type: 'number', description: 'Time limit for this step in milliseconds.' },
          },
        },
      },
      recipe: { type: 'string', enum: [...RECIPES], description: 'A ready-made chain instead of steps: git_status, verify (the project\'s own checks), or commit.' },
      message: { type: 'string', description: 'commit: the commit message.' },
      paths: { type: 'array', items: { type: 'string' }, description: 'commit: paths to stage first; without them, what is already staged is committed.' },
      workdir: { type: 'string', description: 'Working directory for every step that sets none.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          recipe: { type: 'string', enum: [...RECIPES] },
          shell: { type: 'string', required: true, enum: ['bash', 'pwsh'] },
          summary: { type: 'string', required: true },
          steps: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'number', required: true },
                command: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: ['passed', 'failed', 'skipped'] },
                exitCode: { required: true, oneOf: [{ type: 'integer' }, { type: 'null' }] },
                durationMs: { type: 'number', required: true },
                output: { type: 'string', required: true },
                note: { type: 'string' },
              },
            },
          },
          report: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatRunChain(value, settings) }],
    },
    presentCall: (args: unknown) => {
      const { steps, recipe } = args as RunChainArgs
      const title = recipe === undefined ? `run_chain: ${String(steps?.length ?? 0)} steps` : `run_chain: ${recipe}`
      const commands = (steps ?? []).map((step, index) => `${String(index + 1)}. ${step.command}`).join('\n')
      return { card: 'generic', title, kind: 'execute', ...commands.length > 0 ? { content: [{ type: 'text', text: `\`\`\`console\n${commands}\n\`\`\`` }] } : {} }
    },
    async execute(args: RunChainArgs, exec) {
      validateRunChainArgs(args, settings.maxSteps)
      const shell = shellFor(exec)
      const steps: readonly ChainStep[] = args.recipe === 'git_status'
        ? gitStatusSteps()
        : args.recipe === 'commit'
          ? commitSteps(shell, args.message as string, args.paths ?? [])
          : args.recipe === 'verify'
            ? await verifySteps(await rootReader(exec))
            : args.steps as readonly ChainStep[]
      if (steps.length === 0) {
        throw new Error('verify found no checks: the workspace root has no package.json scripts (typecheck, lint, test), pyproject.toml with pytest, ruff or mypy, Cargo.toml, or go.mod; pass steps instead')
      }
      const outcomes: StepOutcome[] = []
      let anyFailed = false
      const started = Date.now()
      const runStep = async (index: number): Promise<StepOutcome> => {
        const step = steps[index] as ChainStep
        const workdir = step.workdir ?? args.workdir
        const begin = Date.now()
        const result = await ctx.tools.execute({
          callId: ToolCallId(`${String(exec.callId)}:chain:${String(index + 1)}`),
          rootCallId: exec.rootCallId,
          name: shell,
          arguments: {
            command: step.command,
            description: step.description ?? `Step ${String(index + 1)} of a command chain`,
            timeoutMs: step.timeoutMs ?? settings.stepTimeoutMs,
            ...workdir === undefined ? {} : { workdir },
          },
          ...exec.agent === undefined ? {} : { agent: exec.agent },
          parent: exec.token,
          signal: exec.signal,
        })
        if (exec.signal.aborted) {
          const error = new HarnessError('tool call aborted', TOOL_ABORTED)
          error.name = 'AbortError'
          throw error
        }
        const answer = readShellResult(result)
        return {
          index,
          command: step.command,
          status: answer.failed ? 'failed' : 'passed',
          exitCode: answer.exitCode,
          durationMs: Date.now() - begin,
          output: answer.output,
          ...answer.note === undefined ? {} : { note: answer.note },
        }
      }
      for (const group of groupSteps(steps)) {
        const failedBefore = anyFailed
        const ran = await Promise.all(group.map(async (index): Promise<StepOutcome> => {
          const step = steps[index] as ChainStep
          if (!shouldRun(step.run, failedBefore)) {
            return {
              index,
              command: step.command,
              status: 'skipped',
              exitCode: null,
              durationMs: 0,
              output: '',
              note: step.run === 'failure' ? 'nothing failed before it' : 'an earlier step failed',
            }
          }
          return await runStep(index)
        }))
        for (const outcome of ran) {
          outcomes.push(outcome)
          if (outcome.status === 'failed') anyFailed = true
        }
      }
      const report = recipeReport(args.recipe, outcomes, settings.maxListedPaths)
      const value: RunChainValue = {
        ...args.recipe === undefined ? {} : { recipe: args.recipe },
        shell,
        summary: summaryLine(outcomes, Date.now() - started),
        steps: outcomes.map(outcome => ({ ...outcome })),
        ...report === undefined ? {} : { report },
      }
      return value
    },
  }))
}
