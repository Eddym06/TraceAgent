/**
 * One live `probe` interpreter: sends a request to its driver and collects that call's output up to
 * the driver's end mark, or until the process exits or the caller aborts. A call that outlives its time limit stays
 * running in the process, and a later {@link ProbeProcess.collect} waits for it again.
 * @module @eddym06/traceagent-tool-probe/process
 */

import { randomUUID } from 'node:crypto'
import type { SubprocessHandle, SubprocessOutcome } from '@eddym06/traceagent-subprocess'

/** What one call printed, and what its code returned or threw. */
export interface ProbeAnswer {
  readonly stdout: string
  readonly stderr: string
  /** The inspected value of the last expression, when it had one. */
  readonly value?: string
  /** The error the code threw, with its stack or traceback. */
  readonly error?: string
}

/** How one call ended. */
export type ProbeOutcome =
  | { readonly kind: 'answered'; readonly answer: ProbeAnswer }
  | { readonly kind: 'running'; readonly stdout: string; readonly stderr: string }
  | { readonly kind: 'exited'; readonly stdout: string; readonly stderr: string; readonly exit: string }

const CUT = '\n[… output cut …]\n'

/**
 * Keep the start and the end of a long text.
 * @param text - the text.
 * @param max - the most characters kept, the cut notice aside.
 * @returns the text, or its first and last halves around a cut notice.
 */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const half = Math.floor(max / 2)
  return text.slice(0, half) + CUT + text.slice(text.length - half)
}

/**
 * Describe how a process ended.
 * @param outcome - the exit facts, or the error that stopped the process.
 * @returns a short phrase such as `exited with code 1`.
 */
export function describeExit(outcome: SubprocessOutcome | Error): string {
  if (outcome instanceof Error) return `could not run: ${outcome.message}`
  if (outcome.signal !== null) return `was stopped by ${outcome.signal}`
  return `exited with code ${String(outcome.exitCode)}`
}

/** A driver process and the output it printed since the last call's end mark. */
export class ProbeProcess {
  /** Calls run so far. */
  calls = 0
  private stdout = ''
  private stderr = ''
  private ended: SubprocessOutcome | Error | undefined
  private wake: (() => void) | undefined
  private pending: { readonly mark: string; readonly started: number } | undefined

  /**
   * @param handle - the spawned driver, with piped stdin, stdout, and stderr.
   * @param mode - the access mode it was started under.
   * @param bufferChars - the most characters kept per stream while a call runs.
   */
  constructor(private readonly handle: SubprocessHandle, readonly mode: string, private readonly bufferChars: number) {
    for (const [stream, key] of [[handle.stdout, 'stdout'], [handle.stderr, 'stderr']] as const) {
      stream?.setEncoding('utf8')
      stream?.on('data', (chunk: string) => {
        this[key] = cutMiddle(this[key] + chunk, this.bufferChars)
        this.wake?.()
      })
    }
    handle.stdin?.on('error', () => {})
    handle.done.then(
      (outcome) => { this.ended = outcome; this.wake?.() },
      (error: unknown) => { this.ended = error instanceof Error ? error : new Error(String(error)); this.wake?.() },
    )
  }

  /** Whether the process has ended. */
  get exited(): boolean {
    return this.ended !== undefined
  }

  /** When the code still running started, or `undefined` when the process is free. */
  get runningSince(): number | undefined {
    return this.pending?.started
  }

  /**
   * Run code in the process, which must have no code still running.
   * @param code - the code.
   * @param ts - strip TypeScript types first (Node only).
   * @param timeoutMs - how long to wait for it.
   * @param signal - cancels the call; the process is stopped.
   * @returns how the call ended.
   * @throws the signal's reason when it aborts.
   */
  async run(code: string, ts: boolean, timeoutMs: number, signal: AbortSignal): Promise<ProbeOutcome> {
    this.calls += 1
    const id = this.calls
    const mark = `__TA_PROBE_${randomUUID()}__`
    this.handle.stdin?.write(`${JSON.stringify({ id, mark, code, ts })}\n`)
    this.pending = { mark, started: Date.now() }
    return await this.collect(timeoutMs, signal)
  }

  /**
   * Wait for the code still running.
   * @param timeoutMs - how long to wait this time.
   * @param signal - cancels the wait; the process is stopped.
   * @returns how the wait ended.
   * @throws Error when no code is running; the signal's reason when it aborts.
   */
  async collect(timeoutMs: number, signal: AbortSignal): Promise<ProbeOutcome> {
    if (this.pending === undefined) throw new Error('probe: no code is running in this process.')
    const { mark } = this.pending
    const waited = Date.now()
    while (true) {
      const answer = this.take(mark)
      if (answer !== undefined) {
        this.pending = undefined
        return { kind: 'answered', answer }
      }
      if (this.ended !== undefined) {
        return { kind: 'exited', stdout: this.drain('stdout'), stderr: this.drain('stderr'), exit: describeExit(this.ended) }
      }
      if (signal.aborted) {
        this.close()
        throw signal.reason
      }
      const left = timeoutMs - (Date.now() - waited)
      // The buffers stay whole, so the answer still carries everything printed and its end marks.
      if (left <= 0) return { kind: 'running', stdout: this.stdout, stderr: this.stderr }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer)
          signal.removeEventListener('abort', done)
          this.wake = undefined
          resolve()
        }
        const timer = setTimeout(done, left)
        signal.addEventListener('abort', done, { once: true })
        this.wake = done
      })
    }
  }

  /** Stop the process; its state is gone. */
  close(): void {
    this.handle.stdin?.end()
    this.handle.terminate()
  }

  private drain(key: 'stdout' | 'stderr'): string {
    const text = this[key]
    this[key] = ''
    return text
  }

  private take(mark: string): ProbeAnswer | undefined {
    const errEnd = this.stderr.indexOf(`${mark}\n`)
    const outEnd = this.stdout.indexOf(mark)
    const line = outEnd < 0 ? -1 : this.stdout.indexOf('\n', outEnd)
    if (errEnd < 0 || line < 0) return undefined
    const reply = JSON.parse(this.stdout.slice(outEnd + mark.length, line)) as { value?: string; error?: string }
    const answer: ProbeAnswer = {
      stdout: this.stdout.slice(0, outEnd),
      stderr: this.stderr.slice(0, errEnd),
      ...reply.value === undefined ? {} : { value: reply.value },
      ...reply.error === undefined ? {} : { error: reply.error },
    }
    this.stdout = this.stdout.slice(line + 1)
    this.stderr = this.stderr.slice(errEnd + mark.length + 1)
    return answer
  }
}
