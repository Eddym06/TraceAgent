/**
 * Generic-task adaptation for background pwsh process handles — the shell-agnostic
 * twin of `ta-tool-bash`'s background adaptation.
 *
 * @module @eddym06/traceagent-tool-pwsh/background
 */

import { formatLimit } from '@eddym06/traceagent-shell'
import type { ShellProcess, ShellRunResult } from '@eddym06/traceagent-shell'

/* jscpd:ignore-start -- deliberate twin of ta-tool-bash/background.ts (Agent Note). */

/**
 * Map a settled background process onto the generic task-outcome vocabulary:
 * `killed` stays `killed` (detail: the signal when one is known), everything
 * else is `completed` with the exit code as detail. A nonzero command exit is
 * reported, not failed, exactly like the foreground rendering.
 * @param proc - the settled process handle.
 * @returns the outcome for the `ctx.jobs` registration.
 */
export function processOutcome(proc: ShellProcess): { status: 'completed' | 'killed'; detail: string } {
  // TODO(background-infrastructure-outcome): widen ShellProcess with an explicit
  // infrastructure-failure outcome, then map spawn failures and
  // sandbox.runnerFailed to task `failed`. The current contract aliases a spawn
  // failure with a signal-less kill and a runner failure with an ordinary
  // wrapper exit; real nonzero command exits must remain `completed`.
  if (proc.status === 'killed') {
    return { status: 'killed', detail: proc.signal !== null ? `signal: ${proc.signal}` : 'killed before exit' }
  }
  return { status: 'completed', detail: `exit code: ${proc.exitCode ?? 0}` }
}
/**
 * Map the result of a foreground command that was moved to the background onto the job outcome vocabulary.
 * A command stopped by a cancel, an abort or its timeout is `killed`; everything else is `completed` with
 * its exit code, exactly like a process started in the background. The rendered output rides on the outcome
 * because a moved command's output is only available once it has ended.
 * @param result - the settled foreground result.
 * @param output - the model-facing rendering of that result.
 * @returns the outcome for the `ctx.jobs` registration.
 */
export function settledOutcome(
  result: Pick<ShellRunResult, 'timedOut' | 'aborted' | 'signal' | 'exitCode' | 'timeoutMs'>,
  output: string,
): { status: 'completed' | 'killed'; detail: string; output: string } {
  if (result.timedOut) return { status: 'killed', detail: `timed out after ${String(result.timeoutMs)}ms`, output }
  if (result.aborted) return { status: 'killed', detail: result.signal !== null ? `signal: ${result.signal}` : 'killed before exit', output }
  return { status: 'completed', detail: `exit code: ${String(result.exitCode ?? 0)}`, output }
}

/** Start of the notice a model reads for a moved command; the result presenter recognizes a moved call by it. */
export const MOVED_PREFIX = 'The command was still running after '

/**
 * The notice a model reads when its command outlived the wait and became a job.
 * @param jobId - registry id of the new job.
 * @param startedAt - epoch ms the command began.
 * @param waitedMs - how long the call waited before moving it.
 * @returns the model-visible text.
 * @param timeoutMs - longest time to wait, in milliseconds.
 */
export function movedNotice(jobId: string, startedAt: number, waitedMs: number, timeoutMs?: number): string {
  return `${MOVED_PREFIX}${String(Math.round(waitedMs / 1000))}s, so it was moved to the background as job ${jobId} `
    + `(started ${new Date(startedAt).toISOString()}). It keeps running: continue with other work, check it later with job_output, or stop it with job_kill. `
    + (timeoutMs === undefined
      ? 'Its timeout still counts from the start, and its output arrives when it ends.'
      : `It is stopped ${formatLimit(timeoutMs)} after its start if it has not ended (pass your own timeoutMs for longer work), and its output arrives when it ends.`)
}

/**
 * The text a model reads when a command it started in the background is running.
 * @param jobId - registry id of the new job.
 * @param service - true when the job is a service with no deadline.
 * @param timeoutMs - the deadline the job runs under, when it has one.
 * @returns the model-visible text.
 */
export function backgroundStartedText(jobId: string, service: boolean, timeoutMs: number | undefined): string {
  if (service) {
    return `started background job ${jobId} as a service: it has no timeout and runs until you stop it with job_kill or the session ends. Read its log with job_output.`
  }
  return timeoutMs === undefined
    ? `started background job ${jobId}`
    : `started background job ${jobId}; it is stopped after ${formatLimit(timeoutMs)} if it has not ended (set your own timeoutMs for longer work, or service: true for a server).`
}
/* jscpd:ignore-end */
