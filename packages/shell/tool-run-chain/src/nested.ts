/**
 * One command run through the session's own shell tool as a child of a tool call, so it gets that
 * tool's sandbox, environment, output limits, and background handling. Shared with other shell tools.
 * @module @eddym06/traceagent-tool-run-chain/nested
 */

import type { Context } from '@eddym06/cordis'
import { HarnessError, ToolCallId } from '@eddym06/traceagent-llm'
import { TOOL_ABORTED } from '@eddym06/traceagent-tools'
import type { ToolExecution, ToolExecutionResult } from '@eddym06/traceagent-tools'
import type { ShellKind } from './git.ts'

/** What a shell tool returns for a command that finished in the foreground. */
export interface NestedShellForeground {
  readonly kind: 'foreground'
  readonly exitCode: number | null
  readonly timedOut: boolean
  readonly stdout: { readonly text: string; readonly spillPath?: string }
  readonly stderr: { readonly text: string; readonly spillPath?: string }
  readonly sandbox?: { readonly mode: string; readonly denied: boolean }
}

/** What a shell tool returns: the finished command, or the job it moved to the background. */
export type NestedShellValue = NestedShellForeground | { readonly kind: 'background'; readonly jobId: string }

/** The command a nested shell call runs. */
export interface NestedShellCommand {
  readonly command: string
  readonly description: string
  /** Time limit; left out, the shell tool applies its own. */
  readonly timeoutMs?: number | undefined
  readonly workdir?: string | undefined
  /** Start it as a background job (`job`), or as one without a time limit (`service`), instead of waiting for it. */
  readonly background?: 'job' | 'service' | undefined
}

/**
 * The shell tool a call should use.
 * @param ctx - plugin context with the tool registry.
 * @param exec - the calling tool execution, whose agent decides which tools it has.
 * @param setting - a fixed shell, or `auto` for bash when the agent has it and pwsh otherwise.
 * @returns the shell tool's name.
 */
export function pickShell(ctx: Context, exec: ToolExecution, setting: 'auto' | ShellKind): ShellKind {
  if (setting !== 'auto') return setting
  return ctx.tools.get('bash', exec.agent) === undefined ? 'pwsh' : 'bash'
}

/**
 * Run one command through the shell tool as a child of the calling execution.
 * @param ctx - plugin context with the tool registry.
 * @param exec - the calling tool execution.
 * @param shell - the shell tool to run it with.
 * @param idSuffix - what tells this child apart from the call's other children in its call id.
 * @param run - the command, its description, timeout, and folder.
 * @returns the shell tool's result.
 * @throws HarnessError named `AbortError` when the calling execution was aborted.
 */
export async function runNestedShell(
  ctx: Context,
  exec: ToolExecution,
  shell: ShellKind,
  idSuffix: string,
  run: NestedShellCommand,
): Promise<ToolExecutionResult> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`${String(exec.callId)}:${idSuffix}`),
    rootCallId: exec.rootCallId,
    name: shell,
    arguments: {
      command: run.command,
      description: run.description,
      ...run.timeoutMs === undefined ? {} : { timeoutMs: run.timeoutMs },
      ...run.workdir === undefined ? {} : { workdir: run.workdir },
      ...run.background === undefined ? {} : run.background === 'job' ? { run_in_background: true } : { service: true },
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
  return result
}
