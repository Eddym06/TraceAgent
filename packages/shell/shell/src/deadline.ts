/**
 * A deadline for a background process, and the wording of a time limit. A foreground command has the
 * executor's own timeout; a background process has none, so the tool that starts it applies one here.
 * @module @eddym06/traceagent-shell/deadline
 */

/** A running deadline over a background process. */
export interface BackgroundDeadline {
  /** True once the deadline stopped the process. */
  readonly expired: () => boolean
}

/**
 * Stop a process when `timeoutMs` passes before it ends.
 * @param kill - stops the process; called once, when the deadline passes.
 * @param timeoutMs - the limit, in milliseconds.
 * @param done - settles when the process ends, however it ends; the timer is cleared then.
 * @returns the deadline, whose `expired()` tells whether it was the cause of the stop.
 */
export function killAfter(kill: () => void, timeoutMs: number, done: Promise<unknown>): BackgroundDeadline {
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    kill()
  }, timeoutMs)
  timer.unref()
  const clear = (): void => { clearTimeout(timer) }
  done.then(clear, clear)
  return { expired: () => expired }
}

/**
 * Write a time limit the way a person says it.
 * @param ms - the limit, in milliseconds.
 * @returns for example `45 s`, `10 min` or `2 h`.
 */
export function formatLimit(ms: number): string {
  if (ms < 90_000) return `${String(Math.round(ms / 1000))} s`
  if (ms < 90 * 60_000) return `${String(Math.round(ms / 60_000))} min`
  return `${String(Math.round(ms / 3_600_000))} h`
}
