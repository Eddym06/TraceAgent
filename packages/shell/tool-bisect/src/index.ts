/**
 * Model-facing `bisect`: finds the commit that broke something by running `git bisect` with a
 * command that fails on the bug. It works in a detached worktree of its own, so the user's working
 * tree, index, and branch stay as they are, and the whole run is one nested call of the
 * deployment's `bash` or `pwsh` tool, under the same sandbox and approvals as any command.
 * @module @eddym06/traceagent-tool-bisect
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { HarnessError, ToolCallId } from '@eddym06/traceagent-llm'
import { defineTool, TOOL_ABORTED } from '@eddym06/traceagent-tools'
import type { ToolExecution, ToolExecutionResult } from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-system-prompt'
import { formatReport, parseReport } from './report.ts'
import type { BisectStatus } from './report.ts'
import { bashScript, pwshScript } from './script.ts'
import type { ShellKind } from './script.ts'

export { formatReport, parseReport } from './report.ts'
export type { BisectEnds, BisectReport, BisectStatus } from './report.ts'
export { bashScript, pwshScript, quote } from './script.ts'
export type { BisectPlan, ShellKind } from './script.ts'

export const name = 'tool-bisect'
export const inject = ['tools', 'systemPrompt']

/** Configuration for `bisect`. */
export interface Config {
  /** The shell tool the bisect runs through; `auto` takes `bash` when it is registered, otherwise `pwsh`. */
  shell?: 'auto' | ShellKind
  /**
   * Time limit for a bisect that sets none, in milliseconds. Keep it at or under the shell tool's
   * move-to-background wait so the result comes back in the same call.
   */
  timeoutMs?: number
  /** The longest time limit a call may ask for, in milliseconds. */
  maxTimeoutMs?: number
  /** Most lines of the first bad commit's diff in the result. */
  diffLines?: number
  /** Most lines of the command's output in the result. */
  outputLines?: number
}

export const Config: z<Config> = z.object({
  shell: z.union(['auto', 'bash', 'pwsh']).default('auto'),
  timeoutMs: z.natural().min(1).default(120_000),
  maxTimeoutMs: z.natural().min(1).default(1_800_000),
  diffLines: z.natural().min(1).default(200),
  outputLines: z.natural().min(1).default(40),
})

/** The arguments the model passes. */
export interface BisectArgs {
  readonly command: string
  readonly good: string
  readonly bad?: string
  readonly setup?: string
  readonly workdir?: string
  readonly timeoutMs?: number
}

/** The result value. */
export interface BisectValue {
  /** How the bisect ended; `failed` when the shell call itself did not finish. */
  status: BisectStatus | 'failed'
  /** The first bad commit, when one was found. */
  commit?: string
  /** The model-facing text. */
  text: string
}

const REF = /^[^\s-][^\s]*$/

/**
 * Check the arguments before anything runs.
 * @param args - the call arguments.
 * @param maxTimeoutMs - the longest time limit allowed.
 */
export function validateBisectArgs(args: BisectArgs, maxTimeoutMs: number): void {
  if (typeof args.command !== 'string' || args.command.trim().length === 0) throw new Error('command must be a non-empty command')
  for (const [key, value] of [['good', args.good], ['bad', args.bad]] as const) {
    if (value === undefined && key === 'bad') continue
    if (typeof value !== 'string' || !REF.test(value)) {
      throw new Error(`${key} must be a commit, branch, or tag (no spaces, not starting with -), such as v1.2.0 or HEAD~20`)
    }
  }
  if (args.setup !== undefined && (typeof args.setup !== 'string' || args.setup.trim().length === 0)) {
    throw new Error('setup must be a non-empty command when given')
  }
  const timeout = args.timeoutMs
  if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0 || timeout > maxTimeoutMs)) {
    throw new Error(`timeoutMs must be a positive number up to ${String(maxTimeoutMs)}`)
  }
}

interface ForegroundValue {
  kind: 'foreground'
  exitCode: number | null
  timedOut: boolean
  stdout: { text: string; spillPath?: string }
  stderr: { text: string }
}

/**
 * Read the nested shell call's result.
 * @param result - the nested call's result.
 * @param marker - the word that starts each of the script's own lines.
 * @param ends - the range and the diff limit, for the text.
 * @returns the result value.
 */
export function readBisectResult(
  result: ToolExecutionResult,
  marker: string,
  ends: { good: string; bad: string; diffLines: number },
): BisectValue {
  if (result.isError) return { status: 'failed', text: `bisect did not run: ${result.error.message}` }
  const value = result.value as unknown as ForegroundValue | { kind: 'background'; jobId: string }
  if (value.kind === 'background') {
    return {
      status: 'failed',
      text: `bisect moved to the background as job ${value.jobId}. Read it with job_output when it ends: lines that start with ${marker} are its own report, the worktree is removed when it finishes.`,
    }
  }
  const report = parseReport(value.stdout.text, marker)
  if (report === undefined || value.timedOut) {
    const reason = value.timedOut ? 'it timed out; pass a longer timeoutMs or a narrower range' : `the shell exited ${String(value.exitCode)}`
    const printed = [value.stdout.text, value.stderr.text].map(text => text.trim()).filter(text => text.length > 0).join('\n')
    const spill = value.stdout.spillPath === undefined ? '' : `\nFull output: ${value.stdout.spillPath}`
    return { status: 'failed', text: `bisect did not finish: ${reason}.${printed.length > 0 ? `\n${printed.split('\n').slice(-40).join('\n')}` : ''}${spill}` }
  }
  return {
    status: report.status,
    ...report.commit === undefined ? {} : { commit: report.commit },
    text: formatReport(report, ends),
  }
}

const SECTION = `## bisect\n${[
  'When something worked at an older commit and fails now, use bisect instead of checking out commits by hand.',
  'Give it a command that exits 0 when the code is good and non-zero when the bug is there (exit 125 skips a commit),',
  'a good commit, and optionally the bad one (HEAD by default) and a setup command such as an install or build that runs at each commit first.',
  'It runs `git bisect` in a separate worktree, so your files, index, and branch stay as they are,',
  'and returns the first bad commit with its message, author, files, diff, and the command\'s output there.',
  'Make the command fast and specific to the bug: one test, not the whole suite.',
].join(' ')}`

export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:bisect',
    order: ctx.systemPrompt.getSectionOrder('TOOL_BISECT'),
    text: SECTION,
  })

  const shellFor = (exec: ToolExecution): ShellKind => {
    if (settings.shell !== 'auto') return settings.shell
    return ctx.tools.get('bash', exec.agent) === undefined ? 'pwsh' : 'bash'
  }

  ctx.tools.register(defineTool({
    name: 'bisect',
    description: 'Find the commit that introduced a bug: runs git bisect in a separate worktree with a command that fails on the bug, and returns the first bad commit with its message, author, files, and diff.',
    parameters: {
      command: { type: 'string', required: true, description: 'Exits 0 when the code is good, non-zero when the bug is there, 125 to skip a commit. Runs in the same folder of each checked-out commit.' },
      good: { type: 'string', required: true, description: 'A commit, branch, or tag where the command passes.' },
      bad: { type: 'string', description: 'A commit, branch, or tag where it fails. Default HEAD.' },
      setup: { type: 'string', description: 'Runs at each commit before the command, such as an install or build; when it fails the commit is skipped.' },
      workdir: { type: 'string', description: 'The folder inside the repository to run in; relative to the workspace.' },
      timeoutMs: { type: 'number', description: 'Time limit for the whole bisect in milliseconds.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, enum: ['found', 'ambiguous', 'bad-passes', 'bad-skipped', 'good-fails', 'stopped', 'error', 'failed'] },
          commit: { type: 'string' },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { command, good, bad } = args as BisectArgs
      return {
        card: 'generic',
        title: `bisect: ${good}..${bad ?? 'HEAD'}`,
        kind: 'execute',
        content: [{ type: 'text', text: `\`\`\`console\n${command}\n\`\`\`` }],
      }
    },
    async execute(args: BisectArgs, exec) {
      validateBisectArgs(args, settings.maxTimeoutMs)
      const shell = shellFor(exec)
      const nonce = randomBytes(6).toString('hex')
      const marker = `@@TA-BISECT-${nonce}@@`
      const bad = args.bad ?? 'HEAD'
      const plan = {
        command: args.command,
        good: args.good,
        bad,
        id: `ta-bisect-${nonce}`,
        diffLines: settings.diffLines,
        outputLines: settings.outputLines,
        marker,
        ...args.setup === undefined ? {} : { setup: args.setup },
      }
      const result = await ctx.tools.execute({
        callId: ToolCallId(`${String(exec.callId)}:bisect`),
        rootCallId: exec.rootCallId,
        name: shell,
        arguments: {
          command: shell === 'bash' ? bashScript(plan) : pwshScript(plan),
          description: `git bisect between ${args.good} and ${bad}`,
          timeoutMs: args.timeoutMs ?? settings.timeoutMs,
          ...args.workdir === undefined ? {} : { workdir: args.workdir },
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
      return readBisectResult(result, marker, { good: args.good, bad, diffLines: settings.diffLines })
    },
  }))
}
