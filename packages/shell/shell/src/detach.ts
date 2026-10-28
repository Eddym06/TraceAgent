/**
 * A foreground command that may outlive its wait. The caller starts it with `run`, waits up to `afterMs`,
 * and either gets the finished result or a handle to the command still running, so the tool can hand it to
 * the background-job registry instead of blocking the model.
 * @module @eddym06/traceagent-shell/detach
 */

import type { ShellRunResult } from './types.ts'

/** Outcome of {@link runDetachable}. */
export type DetachableRun =
  | {
    /** The command ended within the wait. */
    readonly kind: 'finished'
    readonly result: ShellRunResult
  }
  | {
    /** The wait ran out and the command is still running. */
    readonly kind: 'running'
    /** Settles with the result when the command ends, however it ends. */
    readonly settled: Promise<ShellRunResult>
    /** Stops the command; later calls change nothing. */
    readonly cancel: () => void
    /** Epoch ms the command began. */
    readonly startedAt: number
  }

/** Inputs of {@link runDetachable}. */
export interface DetachableRunOptions {
  /** Starts the command. The signal aborts it and is the only way to stop it after it is detached. */
  readonly run: (signal: AbortSignal) => Promise<ShellRunResult>
  /** The tool call's signal: while the caller waits it also stops the command; once detached it no longer does. */
  readonly signal?: AbortSignal | undefined
  /** How long to wait for the command to end before detaching it, in milliseconds. */
  readonly afterMs: number
  /** Clock for the start time; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * Run a command and wait for it up to `afterMs`. The tool call's own cancellation reaches the command only
 * while the caller still waits: a detached command belongs to its job, which stops it through `cancel`.
 * @param options - the command, the wait, and the caller's cancellation.
 * @returns the finished result, or the running command to adopt as a background job.
 * @throws when the command's promise rejects before the wait ends.
 */
export async function runDetachable(options: DetachableRunOptions): Promise<DetachableRun> {
  const startedAt = (options.now ?? Date.now)()
  const own = new AbortController()
  const forward = (): void => { own.abort(options.signal?.reason) }
  if (options.signal?.aborted === true) forward()
  else options.signal?.addEventListener('abort', forward, { once: true })
  const settled = options.run(own.signal)
  let timer: ReturnType<typeof setTimeout> | undefined
  const waitedOut = new Promise<'detach'>((resolve) => {
    timer = setTimeout(() => { resolve('detach') }, options.afterMs)
  })
  try {
    const first = await Promise.race([settled.then(result => ({ result })), waitedOut])
    if (first === 'detach') {
      options.signal?.removeEventListener('abort', forward)
      return { kind: 'running', settled, cancel: () => { own.abort(new Error('background job cancelled')) }, startedAt }
    }
    options.signal?.removeEventListener('abort', forward)
    return { kind: 'finished', result: first.result }
  } catch (error) {
    options.signal?.removeEventListener('abort', forward)
    throw error
  } finally {
    clearTimeout(timer)
  }
}
