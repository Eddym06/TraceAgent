import { afterEach, describe, expect, it, vi } from 'vitest'
import { runDetachable } from '../src/detach.ts'
import type { ShellRunResult } from '../src/types.ts'

afterEach(() => { vi.useRealTimers() })

function result(over: Partial<ShellRunResult> = {}): ShellRunResult {
  return {
    exitCode: 0, signal: null, timedOut: false, aborted: false, timeoutMs: 120_000,
    stdout: { text: 'out', truncated: false }, stderr: { text: '', truncated: false },
    ...over,
  }
}

/** A command that settles when told to, and records the signal it was given. */
function controllable() {
  let finish!: (value: ShellRunResult) => void
  let fail!: (reason: unknown) => void
  let signal!: AbortSignal
  const run = (given: AbortSignal): Promise<ShellRunResult> => {
    signal = given
    return new Promise<ShellRunResult>((resolve, reject) => { finish = resolve; fail = reject })
  }
  return { run, finish: (value: ShellRunResult) => { finish(value) }, fail: (reason: unknown) => { fail(reason) }, signal: () => signal }
}

describe('runDetachable', () => {
  it('returns the result of a command that ends within the wait', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const pending = runDetachable({ run: command.run, afterMs: 120_000 })
    command.finish(result())
    await expect(pending).resolves.toEqual({ kind: 'finished', result: result() })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('hands back the running command when the wait runs out, and settles later with its result', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    const command = controllable()
    const pending = runDetachable({ run: command.run, afterMs: 120_000 })
    await vi.advanceTimersByTimeAsync(120_000)
    const moved = await pending
    expect(moved.kind).toBe('running')
    if (moved.kind !== 'running') throw new Error('expected a running command')
    expect(moved.startedAt).toBe(5_000)
    command.finish(result({ exitCode: 3 }))
    await expect(moved.settled).resolves.toMatchObject({ exitCode: 3 })
  })

  it('stops a command the caller cancels while still waiting', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const caller = new AbortController()
    const pending = runDetachable({ run: command.run, signal: caller.signal, afterMs: 120_000 })
    caller.abort(new Error('user stopped'))
    expect(command.signal().aborted).toBe(true)
    command.finish(result({ aborted: true, exitCode: null }))
    await expect(pending).resolves.toMatchObject({ kind: 'finished', result: { aborted: true } })
  })

  it('starts an already cancelled command with an aborted signal', async () => {
    const command = controllable()
    const caller = new AbortController()
    caller.abort(new Error('already stopped'))
    const pending = runDetachable({ run: command.run, signal: caller.signal, afterMs: 120_000 })
    expect(command.signal().aborted).toBe(true)
    command.finish(result({ aborted: true }))
    await pending
  })

  it('no longer follows the caller once detached, and stops only through cancel()', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const caller = new AbortController()
    const pending = runDetachable({ run: command.run, signal: caller.signal, afterMs: 1_000 })
    await vi.advanceTimersByTimeAsync(1_000)
    const moved = await pending
    if (moved.kind !== 'running') throw new Error('expected a running command')
    caller.abort(new Error('the tool call ended'))
    expect(command.signal().aborted).toBe(false)
    moved.cancel()
    expect(command.signal().aborted).toBe(true)
    moved.cancel()
    command.finish(result({ aborted: true }))
    await expect(moved.settled).resolves.toMatchObject({ aborted: true })
  })

  it('works without a caller signal', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const pending = runDetachable({ run: command.run, afterMs: 50 })
    await vi.advanceTimersByTimeAsync(50)
    expect((await pending).kind).toBe('running')
  })

  it('passes a failure of the command through when it comes before the wait ends', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const caller = new AbortController()
    const pending = runDetachable({ run: command.run, signal: caller.signal, afterMs: 120_000 })
    command.fail(new Error('spawn failed'))
    await expect(pending).rejects.toThrow('spawn failed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads the start time from an injected clock', async () => {
    vi.useFakeTimers()
    const command = controllable()
    const pending = runDetachable({ run: command.run, afterMs: 10, now: () => 42 })
    await vi.advanceTimersByTimeAsync(10)
    const moved = await pending
    expect(moved.kind === 'running' && moved.startedAt).toBe(42)
  })
})
