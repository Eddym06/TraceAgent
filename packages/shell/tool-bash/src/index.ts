/**
 * Model-facing Consumer of the `ctx.shell` capability seam. Background calls
 * register process handles with `ctx.jobs`; their work uses job cancellation
 * rather than the tool-call signal after an id is returned.
 *
 * TODO(permissions): deployment policy belongs in `tools/pre-execute` and
 * sandboxing executors; see docs/architecture.md § Where new behavior goes.
 * @module @eddym06/traceagent-tool-bash
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import { defineTool, TOOL_ABORTED } from '@eddym06/traceagent-tools'
import type { GenericCallView, TerminalCallView, ToolExecution, ToolResult, ToolResultView } from '@eddym06/traceagent-tools'
import { HarnessError } from '@eddym06/traceagent-llm'
import type { Agent } from '@eddym06/traceagent-agent'
import type {} from '@eddym06/traceagent-jobs'
import type {} from '@eddym06/traceagent-user-approval'
import type {} from '@eddym06/traceagent-shell-env'
import type { SandboxExecutionPolicy, SandboxMode } from '@eddym06/traceagent-sandbox'
import { ESCALATION_TARGETS, approveEscalation, canonicalPath, validateEscalationArgs } from '@eddym06/traceagent-sandbox'
import type { SandboxPolicyService } from '@eddym06/traceagent-sandbox-policy'
import { TA_ENV_PREFIX, formatLimit, killAfter, runDetachable } from '@eddym06/traceagent-shell'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import type { DetachableRun, ShellRunResult } from '@eddym06/traceagent-shell'
import { MOVED_PREFIX, backgroundStartedText, movedNotice, processOutcome, settledOutcome } from './background.ts'
import { parseExitStatus, renderProcessRead, renderResult } from './render.ts'

export const name = 'tool-bash'
export const inject = ['tools', 'shell', 'systemPrompt', 'shellEnv']

/** Configuration for the bash tool. */
export interface Config {
  /** Expose `run_in_background` (default true); disabled calls are also rejected. */
  enableRunInBackground?: boolean
  /**
   * How long a foreground command is waited for before it moves to the background as a job, in milliseconds
   * (default 120000; 0 turns the move off). Needs background jobs; a command whose own `timeoutMs` is not longer never moves.
   */
  moveToBackgroundMs?: number
  /**
   * Time limit, in milliseconds, for a command that sets no `timeoutMs` and runs in the background, either from the
   * start or after moving there (default 600000). A server started with `service: true` has none.
   */
  safetyTimeoutMs?: number
}

/** Runtime configuration schema for the bash tool plugin. */
export const Config: z<Config> = z.object({
  enableRunInBackground: z.boolean().default(true),
  moveToBackgroundMs: z.number().min(0).default(120_000),
  safetyTimeoutMs: z.number().min(1).default(600_000),
})

/** Parsed tool args; execute validates value constraints absent from ParameterSchemaSpec. */
interface BashToolArgs {
  command: string
  description: string
  timeoutMs?: number
  workdir?: string
  run_in_background?: boolean
  service?: boolean
  sandbox_permissions?: string
  justification?: string
}

function validateBashArgs(args: BashToolArgs): void {
  if (args.command.trim().length === 0) {
    throw new Error('invalid command: expected a non-empty string')
  }
  if (args.description.trim().length === 0) {
    throw new Error('invalid description: expected a non-empty string')
  }
  if (args.timeoutMs !== undefined && (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0)) {
    throw new Error(`invalid timeoutMs: expected a positive number, got ${JSON.stringify(args.timeoutMs)}`)
  }
  // The escalation pairing (sandbox_permissions ⇔ justification, non-empty) is
  // the shared rule both enforcing families validate identically.
  validateEscalationArgs(args.sandbox_permissions, args.justification)
}

function bashDescription(
  backgroundEnabled: boolean,
  escalationModes: readonly SandboxMode[],
  moveToBackgroundMs: number,
  safetyTimeoutMs: number,
): string {
  const moved = backgroundEnabled && moveToBackgroundMs > 0
    ? ` A command still running after ${String(Math.round(moveToBackgroundMs / 1000))}s is moved to the background on its own: the call then returns its job id and start time, the command keeps running (its \`timeoutMs\` still counts from the start; without one it is stopped after ${formatLimit(safetyTimeoutMs)}), and its output arrives when it ends. Keep working meanwhile and check it with \`job_output\`.`
    : ''
  const background = backgroundEnabled
    ? `Set \`run_in_background: true\` for long-running commands: the call returns a job id immediately; read its output with \`job_output\` and stop it with \`job_kill\`. A background command without \`timeoutMs\` is stopped after ${formatLimit(safetyTimeoutMs)}, so set your own for longer work. For a server or other process that must stay up, set \`service: true\`: it has no timeout and runs until you stop it with \`job_kill\` or the session ends.${moved}`
    : 'Background execution is not available; long-running commands must finish within the timeout.'
  const base = 'Execute a bash command (`bash -c`) and return its stdout/stderr. '
    + 'Each call runs in a fresh shell: no state (cwd, variables, functions) persists between calls — '
    + 'pass `workdir` instead of using `cd`. Non-zero exits are reported as `[exit code: N]`. '
    + `Current harness environment facts are exposed through managed \`$${TA_ENV_PREFIX}*\` variables; inspect them when needed. `
    + 'Commands may run under a file sandbox; a blocked file operation is reported as `[sandbox: file access denied under <mode> mode]` — a policy denial, not a bug in the command; do not retry another way. '
    + 'Long output is truncated to its tail; the full output is saved to a file whose path is reported when available. '
    + background
  if (escalationModes.length === 0) return base
  return base + ' Attempting a command the sandbox may deny is safe and expected: run it and read the '
    + 'marker rather than assuming the denial. When a command is denied and a wider mode would let it '
    + 'succeed, escalate immediately in the same turn — the one sanctioned exception to a denial: retry '
    + 'the exact same command once with `sandbox_permissions` (the narrowest wider mode that suffices) '
    + 'plus a one-sentence `justification`. Do not detour through chat to ask permission first — the '
    + 'approval prompt raised by that retry is how the user consents. If the session states approval '
    + 'prompts are disabled, there is no exception: a denial is final — do not set `sandbox_permissions`. '
    + 'Never escalate speculatively: ground the request in a real denial — normally the one this command '
    + 'just hit; escalating up front is fine only when this session already denied the same access. '
    + 'A rejected escalation is final for that command — stop and explain, never work around '
    + 'it — but it does not forbid attempting or escalating other commands later.'
}

/**
 * Present foreground calls as terminals and background starts as generic cards.
 * The command remains the title on both paths; foreground cwd is passed through
 * for the bridge to resolve, while background descriptions remain card content.
 */
type BashCallArgs = { command: string; description: string; workdir?: string; run_in_background?: boolean }

function presentBashCall(args: BashCallArgs): GenericCallView | TerminalCallView {
  if (args.run_in_background === true) {
    return {
      card: 'generic',
      title: args.command,
      kind: 'execute',
      rawInput: args.command,
      content: [{ type: 'text', text: args.description }],
    }
  }
  return {
    card: 'terminal',
    title: args.command,
    description: args.description,
    ...args.workdir !== undefined ? { cwd: args.workdir } : {},
  }
}

/**
 * Present completed foreground output as a terminal; background acknowledgements
 * and execution errors use generic fenced output without an exit-status pill.
 */
function presentBashResult(args: unknown, result: ToolResult): ToolResultView | undefined {
  const block = result.content.length === 1 ? result.content[0] : undefined
  if (block === undefined || block.type !== 'text') return undefined
  const raw = block.text
  const isBackground = (typeof args === 'object' && args !== null && (args as { run_in_background?: unknown }).run_in_background === true)
    || raw.startsWith(MOVED_PREFIX)
  // Background acknowledgements and errors have no terminal exit status.
  if (isBackground || result.isError) {
    return { card: 'generic', content: [{ type: 'text', text: `\`\`\`console\n${raw.replace(/\n+$/, '')}\n\`\`\`` }] }
  }
  // The exit marker becomes the card's exit pill, so it leaves the output body.
  const { body, ...exit } = parseExitStatus(raw)
  return { card: 'terminal', output: body, ...exit }
}

/**
 * Resolve an explicit workdir first, making a relative one session-workspace-relative;
 * otherwise use the filesystem identity of the session cwd and leave executor
 * defaulting as the fallback. A resolved sandbox-policy root wins so workdir
 * and confinement use the exact same per-call identity.
 */
function resolveWorkdir(
  modelWorkdir: string | undefined,
  exec: { agent?: Agent },
  policyWorkspaceRoot?: string,
): string | undefined {
  const headerCwd = exec.agent?.session.header.cwd
  const sessionCwd = policyWorkspaceRoot ?? (headerCwd === undefined ? undefined : canonicalPath(headerCwd))
  if (modelWorkdir === undefined) return sessionCwd
  if (sessionCwd !== undefined && !isAbsolute(modelWorkdir)) {
    return resolvePath(sessionCwd, modelWorkdir)
  }
  return modelWorkdir
}

/** Detach the executor DTO from readonly Service Definition types into plain JSON data. */
function canonicalBashResult(result: ShellRunResult) {
  const output = (stream: ShellRunResult['stdout']) => ({
    text: stream.text,
    truncated: stream.truncated,
    ...stream.spillPath !== undefined ? { spillPath: stream.spillPath } : {},
  })
  return {
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    aborted: result.aborted,
    timeoutMs: result.timeoutMs,
    ...result.outputHeldOpen === true ? { outputHeldOpen: true } : {},
    stdout: output(result.stdout),
    stderr: output(result.stderr),
    ...result.sandbox !== undefined ? {
      sandbox: {
        mode: result.sandbox.mode,
        denied: result.sandbox.denied,
        ...result.sandbox.enforcement !== undefined ? { enforcement: result.sandbox.enforcement } : {},
        ...result.sandbox.runnerFailed !== undefined ? { runnerFailed: result.sandbox.runnerFailed } : {},
      },
    } : {},
  }
}

/** Canonical background-handle properties shared by the bash output union. */
const BACKGROUND_OUTPUT_PROPERTIES = {
  kind: { type: 'string', required: true, const: 'background' },
  jobId: { type: 'string', required: true },
  /** Present when a foreground command outlived its wait and was moved to the background. */
  movedToBackground: { type: 'boolean' },
  startedAt: { type: 'integer' },
  waitedMs: { type: 'integer' },
  /** True for a server started with `service: true`. */
  service: { type: 'boolean' },
  /** The deadline the job runs under, in milliseconds; absent for a service. */
  timeoutMs: { type: 'number' },
} as const

export function apply(ctx: Context, config: Config = {}): void {
  const backgroundEnabled = config.enableRunInBackground ?? true
  const moveToBackgroundMs = config.moveToBackgroundMs ?? 120_000
  const safetyTimeoutMs = config.safetyTimeoutMs ?? 600_000
  const defaultMode = ctx.shell.sandboxMode
  const escalationModes: readonly SandboxMode[] = defaultMode === undefined ? [] : ESCALATION_TARGETS
  const sandboxPolicy: SandboxPolicyService | undefined = defaultMode === undefined ? undefined : ctx.get('sandboxPolicy')
  if (defaultMode !== undefined && sandboxPolicy === undefined) {
    throw new Error('tool-bash: the mounted bash executor confines but ctx.sandboxPolicy is missing')
  }
  /** Resolve the complete standing policy for this call when a confining executor is mounted. */
  const resolveSandboxPolicy = (exec: ToolExecution): SandboxExecutionPolicy | undefined =>
    sandboxPolicy?.resolve(exec.agent === undefined ? {} : { session: exec.agent.session })

  /**
   * Resolve a sandbox-escalation request through `ctx.approval` BEFORE
   * anything executes, delegating the shared fail-closed sequence (strict
   * widening, channel resolution, outcome mapping) to
   * {@link approveEscalation}. This tool contributes only the composition
   * guard (the fields are unadvertised without a sandboxing executor, yet
   * schema validation checks advertised keys only, so an unadvertised
   * `sandbox_permissions` still reaches execute) and the approval
   * ingredients. The shared policy resolver is required whenever the executor
   * advertises confinement, so a split composition fails at tool-plugin load.
   */
  const approveBashEscalation = (
    mode: string,
    justification: string,
    exec: ToolExecution,
    standingPolicy: SandboxExecutionPolicy | undefined,
  ): Promise<SandboxMode> => {
    if (escalationModes.length === 0) {
      throw new Error('sandbox_permissions is not available in this composition (no sandboxing executor to escalate)')
    }
    const effectiveMode = (standingPolicy as SandboxExecutionPolicy).mode
    return approveEscalation(
      { requestedMode: mode, justification, effectiveMode, subject: 'command' },
      {
        approver: ctx.get('approval'),
        agent: exec.agent,
        callId: exec.callId,
        toolName: 'bash',
        signal: exec.signal,
      },
    )
  }

  // Cross-call guidance belongs in the prompt rather than one-call schema prose.
  ctx.systemPrompt.section({
    name: 'tool:bash',
    order: ctx.systemPrompt.getSectionOrder('TOOL_BASH'),
    text: 'Check the [exit code: N] marker on every bash result; investigate failures before moving on.',
  })

  ctx.tools.register(defineTool({
    name: 'bash',
    description: bashDescription(backgroundEnabled, escalationModes, moveToBackgroundMs, safetyTimeoutMs),
    parameters: {
      command: { type: 'string', required: true, description: 'The bash command to execute.' },
      description: {
        type: 'string',
        required: true,
        description: 'Clear, concise description of what this command does in active voice, '
          + '5-10 words (shown in the UI). Examples: "ls" → "List files in current directory"; '
          + '"git status" → "Show working tree status"; "npm install" → "Install package dependencies".',
      },
      timeoutMs: { type: 'number', description: `Timeout in milliseconds; the command is killed when it expires. Without it, a command that runs in the background is stopped after ${formatLimit(safetyTimeoutMs)}: set your own for work that needs longer.` },
      workdir: { type: 'string', description: 'Working directory for this command. Defaults to the session workspace; a relative path is resolved against it.' },
      ...backgroundEnabled ? {
        run_in_background: { type: 'boolean' as const, description: 'Run in the background and return a job id immediately (collect with job_output, stop with job_kill). Stopped after timeoutMs, or after the default limit when it is not set.' },
        service: { type: 'boolean' as const, description: 'Run a server or other process meant to stay up (dev server, watcher, tunnel) in the background with no timeout. It runs until you stop it with job_kill or the session ends. Implies run_in_background; do not set timeoutMs.' },
      } : {},
      ...escalationModes.length > 0 ? {
        sandbox_permissions: {
          type: 'string' as const,
          enum: [...escalationModes],
          description: 'The wider sandbox mode this command needs. Only valid as a one-shot retry of a command the sandbox just denied; requires justification and user approval.',
        },
        justification: {
          type: 'string' as const,
          description: 'Required with sandbox_permissions: one sentence for the user explaining why this exact command needs the wider access.',
        },
      } : {},
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: BACKGROUND_OUTPUT_PROPERTIES,
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'foreground' },
              exitCode: { required: true, oneOf: [{ type: 'integer' }, { type: 'null' }] },
              signal: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
              timedOut: { type: 'boolean', required: true },
              outputHeldOpen: { type: 'boolean' },
              aborted: { type: 'boolean', required: true },
              timeoutMs: { type: 'number', required: true },
              stdout: {
                type: 'object',
                additionalProperties: false,
                required: true,
                properties: {
                  text: { type: 'string', required: true },
                  truncated: { type: 'boolean', required: true },
                  spillPath: { type: 'string' },
                },
              },
              stderr: {
                type: 'object',
                additionalProperties: false,
                required: true,
                properties: {
                  text: { type: 'string', required: true },
                  truncated: { type: 'boolean', required: true },
                  spillPath: { type: 'string' },
                },
              },
              sandbox: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  mode: { type: 'string', required: true },
                  denied: { type: 'boolean', required: true },
                  enforcement: { type: 'string' },
                  runnerFailed: { type: 'boolean' },
                },
              },
            },
          },
        ],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.kind === 'background'
          ? value.movedToBackground === true
            ? movedNotice(value.jobId, value.startedAt ?? 0, value.waitedMs ?? 0, value.timeoutMs)
            : backgroundStartedText(value.jobId, value.service === true, value.timeoutMs)
          : renderResult(value as { kind: 'foreground' } & ShellRunResult, escalationModes),
      }],
    },
    async execute(args: BashToolArgs, exec) {
      validateBashArgs(args)
      // Description is display metadata; workdir defaults to the caller's session.
      const resolvedPolicy = resolveSandboxPolicy(exec)
      const isolatedRoot = exec.agent === undefined
        ? undefined
        : await resolveBranchWorkspaceRoot(ctx.get('workspaceBranchViews'), exec.agent.session.id, exec.agent.session.header.cwd)
      const standingPolicy = resolvedPolicy === undefined || isolatedRoot === undefined
        ? resolvedPolicy
        : { ...resolvedPolicy, workspaceRoot: isolatedRoot }
      const approvedMode = args.sandbox_permissions !== undefined && args.justification !== undefined
        ? await approveBashEscalation(args.sandbox_permissions, args.justification, exec, standingPolicy)
        : undefined
      const policy = approvedMode === undefined
        ? standingPolicy
        : { ...(standingPolicy as SandboxExecutionPolicy), mode: approvedMode }
      const workdir = resolveWorkdir(args.workdir, exec, standingPolicy?.workspaceRoot ?? isolatedRoot)
      const taEnv = ctx.shellEnv.collect(exec)
      const lentEnv = ctx.shellEnv.lentTo(exec)
      const request = {
        command: args.command,
        ...workdir !== undefined ? { workdir } : {},
        ...args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {},
        ...lentEnv === undefined ? {} : { env: { ...lentEnv } },
        taEnv,
        ...policy !== undefined ? { sandboxPolicy: policy } : {},
      }
      const service = args.service === true
      if (service && args.timeoutMs !== undefined) throw new Error('a service has no timeout: remove timeoutMs')
      if (args.run_in_background === true || service) {
        // Undeclared keys are allowed, so schema omission also needs enforcement.
        if (!backgroundEnabled) {
          throw new Error('run_in_background is disabled for this deployment (enableRunInBackground: false)')
        }
        const jobs = ctx.get('jobs')
        if (jobs === undefined) {
          throw new Error('background jobs unavailable: load @eddym06/traceagent-jobs and @eddym06/traceagent-tool-jobs')
        }
        // The caller owns cancellation until ctx.jobs commits detached ownership.
        if (exec.signal.aborted) {
          const error = new HarnessError('tool call aborted', TOOL_ABORTED)
          error.name = 'AbortError'
          throw error
        }
        // A service has no deadline; any other background command gets the model's timeout or the safety limit.
        const spec = ctx.shell.resolve(service ? request : { ...request, timeoutMs: args.timeoutMs ?? safetyTimeoutMs })
        const limitMs = service ? undefined : spec.timeoutMs
        // Task preflight finishes before the starter can spawn a process.
        const id = jobs.start({
          kind: 'bash',
          label: args.command,
          ...exec.agent ? { owner: exec.agent } : {},
          ...service ? { service: true as const } : {},
          run: () => {
            const proc = ctx.shell.start(spec)
            const deadline = limitMs === undefined ? undefined : killAfter(() => void proc.kill(), limitMs, proc.done)
            return {
              cancel: () => void proc.kill(),
              done: proc.done.then(() => deadline?.expired() === true
                ? { status: 'killed' as const, detail: `timed out after ${String(limitMs)}ms` }
                : processOutcome(proc)),
              readOutput: () => renderProcessRead(proc.readOutput(), proc.sandbox, escalationModes),
            }
          },
        })
        return {
          kind: 'background' as const,
          jobId: id,
          ...service ? { service: true } : {},
          ...limitMs === undefined ? {} : { timeoutMs: limitMs },
        }
      }
      const registry = ctx.get('jobs')
      // A command may outlive the wait only when it can become a job and its own timeout allows it.
      // A command that sets no timeout still gets the safety limit, so a moved command cannot run forever.
      const detachRequest = args.timeoutMs === undefined ? { ...request, timeoutMs: safetyTimeoutMs } : request
      const detachAfterMs = backgroundEnabled && registry !== undefined && moveToBackgroundMs > 0
        && (args.timeoutMs === undefined || args.timeoutMs > moveToBackgroundMs) ? moveToBackgroundMs : 0
      const startMovedJob = (run: Extract<DetachableRun, { kind: 'running' }>): string | undefined => {
        try {
          return (registry as NonNullable<typeof registry>).start({
            kind: 'bash',
            label: args.command,
            ...exec.agent ? { owner: exec.agent } : {},
            startedAt: run.startedAt,
            run: () => ({
              cancel: () => { run.cancel() },
              done: run.settled.then(
                result => settledOutcome(result, renderResult(result, escalationModes)),
                (error: unknown) => ({ status: 'failed' as const, detail: String(error) }),
              ),
            }),
          })
        } catch {
          // The registry refused the job (no controller serves this owner): the call keeps waiting like a foreground call.
          return undefined
        }
      }
      const foreground = detachAfterMs > 0
        ? await runDetachable({
          signal: exec.signal,
          afterMs: detachAfterMs,
          run: signal => ctx.shell.run(ctx.shell.resolve({ ...detachRequest, signal })),
        })
        : { kind: 'finished' as const, result: await ctx.shell.run(ctx.shell.resolve({ ...request, signal: exec.signal })) }
      if (foreground.kind === 'running') {
        const jobId = startMovedJob(foreground)
        if (jobId !== undefined) {
          return {
            kind: 'background' as const,
            jobId,
            movedToBackground: true,
            startedAt: foreground.startedAt,
            waitedMs: Math.max(0, Date.now() - foreground.startedAt),
            timeoutMs: ctx.shell.resolve(detachRequest).timeoutMs,
          }
        }
      }
      const result = foreground.kind === 'running' ? await foreground.settled : foreground.result
      if (result.aborted) {
        const error = new HarnessError('tool call aborted', TOOL_ABORTED)
        error.name = 'AbortError'
        throw error
      }
      return { kind: 'foreground' as const, ...canonicalBashResult(result) }
    },
    presentCall: presentBashCall,
    presentResult: presentBashResult,
  }))
}
