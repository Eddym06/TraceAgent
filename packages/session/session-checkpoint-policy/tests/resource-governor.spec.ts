import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  assessPressure, createHostSampler, createResourceGovernor, modeForLimit, nextLimit, RESOURCE_DEFAULTS, resolveResourceConfig,
  type GovernorMode, type PressureSample, type PressureSampler, type ResolvedResourceConfig,
} from '../src/resource-governor.ts'

const config = (overrides: Parameters<typeof resolveResourceConfig>[0] = {}): ResolvedResourceConfig => resolveResourceConfig(overrides, 'resources')

const IDLE: PressureSample = { cpu: 0.05, loopLagMs: 1, freeMemory: 0.6 }
const BUSY: PressureSample = { cpu: 0.97, loopLagMs: 1, freeMemory: 0.6 }

/** A sampler whose next reading the test chooses. */
function scripted(): PressureSampler & { next: PressureSample; disposed: boolean } {
  return {
    next: IDLE,
    disposed: false,
    sample() { return this.next },
    dispose() { this.disposed = true },
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('fills defaults and rejects values outside their range, naming the offending field', () => {
  expect(resolveResourceConfig(undefined, 'r')).toEqual(RESOURCE_DEFAULTS)
  expect(Object.isFrozen(resolveResourceConfig({ maxConcurrency: 4 }, 'r'))).toBe(true)
  const bad: Array<[Parameters<typeof resolveResourceConfig>[0], string]> = [
    [{ maxConcurrency: 0 }, 'r.maxConcurrency must be a positive integer'],
    [{ minConcurrency: 1.5 }, 'r.minConcurrency must be a positive integer'],
    [{ busyCpu: 1 }, 'r.busyCpu must be greater than 0 and less than 1'],
    [{ lowMemoryFraction: 0 }, 'r.lowMemoryFraction must be greater than 0 and less than 1'],
    [{ busyLoopLagMs: 0 }, 'r.busyLoopLagMs must be a positive number'],
    [{ sampleMs: -1 }, 'r.sampleMs must be a positive number'],
    [{ backgroundYieldMs: -5 }, 'r.backgroundYieldMs must be zero or a positive number'],
    [{ minConcurrency: 8, maxConcurrency: 4 }, 'r.minConcurrency must be less than or equal to maxConcurrency'],
    [{ unknownOption: 1 } as never, 'r.unknownOption is not a resource option'],
  ]
  for (const [value, message] of bad) expect(() => resolveResourceConfig(value, 'r')).toThrow(message)
  expect(resolveResourceConfig({ backgroundYieldMs: 0 }, 'r').backgroundYieldMs).toBe(0)
})

it('calls any single signal over its limit busy, and only comfortable readings calm', () => {
  const c = config()
  expect(assessPressure(IDLE, c)).toBe('calm')
  expect(assessPressure({ ...IDLE, cpu: 0.9 }, c)).toBe('busy')
  expect(assessPressure({ ...IDLE, loopLagMs: 200 }, c)).toBe('busy')
  expect(assessPressure({ ...IDLE, freeMemory: 0.05 }, c)).toBe('busy')
  expect(assessPressure({ ...IDLE, cpu: 0.6 }, c)).toBe('steady')
  expect(assessPressure({ ...IDLE, loopLagMs: 40 }, c)).toBe('steady')
  expect(assessPressure({ ...IDLE, freeMemory: 0.15 }, c)).toBe('steady')
})

it('halves under pressure, grows by an eighth of the range when calm, and stays within bounds', () => {
  const c = config({ maxConcurrency: 16, minConcurrency: 2 })
  expect(nextLimit(16, 'busy', c)).toBe(8)
  expect(nextLimit(3, 'busy', c)).toBe(2)
  expect(nextLimit(2, 'busy', c)).toBe(2)
  expect(nextLimit(4, 'calm', c)).toBe(6)
  expect(nextLimit(15, 'calm', c)).toBe(16)
  expect(nextLimit(5, 'steady', c)).toBe(5)
  expect(nextLimit(1, 'calm', config({ maxConcurrency: 2, minConcurrency: 1 }))).toBe(2)
  expect(modeForLimit(16, c)).toBe('fast')
  expect(modeForLimit(12, c)).toBe('fast')
  expect(modeForLimit(8, c)).toBe('steady')
  expect(modeForLimit(4, c)).toBe('gentle')
  expect(modeForLimit(2, config({ maxConcurrency: 2, minConcurrency: 2 }))).toBe('fast')
})

it('samples the real machine within valid ranges', async () => {
  vi.useRealTimers()
  const sampler = createHostSampler()
  await new Promise(resolve => setTimeout(resolve, 40))
  const first = sampler.sample()
  const second = sampler.sample()
  for (const sample of [first, second]) {
    expect(sample.cpu).toBeGreaterThanOrEqual(0)
    expect(sample.cpu).toBeLessThanOrEqual(1)
    expect(sample.loopLagMs).toBeGreaterThanOrEqual(0)
    expect(sample.freeMemory).toBeGreaterThan(0)
    expect(sample.freeMemory).toBeLessThanOrEqual(1)
  }
  sampler.dispose()
})

it('backs off when the machine is busy, recovers when it calms, and reports each mode change', async () => {
  const sampler = scripted()
  const modes: GovernorMode[] = []
  const governor = createResourceGovernor({ config: config({ sampleMs: 100 }), sampler, onModeChange: (mode) => { modes.push(mode) } })
  expect(governor.snapshot()).toMatchObject({ mode: 'fast', limit: 16, active: 0, queued: 0 })
  sampler.next = BUSY
  await vi.advanceTimersByTimeAsync(100)
  expect(governor.snapshot()).toMatchObject({ mode: 'steady', limit: 8, sample: BUSY })
  await vi.advanceTimersByTimeAsync(300)
  expect(governor.snapshot()).toMatchObject({ mode: 'gentle', limit: 4 })
  sampler.next = IDLE
  await vi.advanceTimersByTimeAsync(1000)
  expect(governor.snapshot()).toMatchObject({ mode: 'fast', limit: 16 })
  expect(modes).toEqual(['steady', 'gentle', 'steady', 'fast'])
  void governor.dispose()
  expect(sampler.disposed).toBe(true)
})

it('never runs more tasks than the limit and serves foreground work before background work', async () => {
  const sampler = scripted()
  const governor = createResourceGovernor({ config: config({ maxConcurrency: 4, minConcurrency: 1, sampleMs: 1000 }), sampler })
  const foreground = governor.limiter('foreground')
  const background = governor.limiter('background')
  const started: string[] = []
  let running = 0
  let peak = 0
  const open: Array<() => void> = []
  const task = (name: string) => async (): Promise<string> => {
    started.push(name)
    running += 1
    peak = Math.max(peak, running)
    await new Promise<void>(resolve => open.push(resolve))
    running -= 1
    return name
  }
  const results = [
    ...['b1', 'b2', 'b3', 'b4'].map(name => background.run(task(name))),
    ...['f1', 'f2', 'f3'].map(name => foreground.run(task(name))),
  ]
  await vi.advanceTimersByTimeAsync(0)
  // Background work holds at most half the four slots; foreground work takes the rest.
  expect(started).toEqual(['b1', 'b2', 'f1', 'f2'])
  expect(governor.snapshot()).toMatchObject({ active: 4, queued: 3 })
  while (open.length > 0) {
    open.shift()?.()
    await vi.advanceTimersByTimeAsync(0)
  }
  expect(await Promise.all(results)).toEqual(['b1', 'b2', 'b3', 'b4', 'f1', 'f2', 'f3'])
  expect(peak).toBeLessThanOrEqual(4)
  expect(started.indexOf('f3')).toBeLessThan(started.indexOf('b3'))
  void governor.dispose()
})

it('passes task results and errors through, including a task that throws before returning a promise', async () => {
  const governor = createResourceGovernor({ config: config(), sampler: scripted() })
  const limiter = governor.limiter('foreground')
  await expect(limiter.run(async () => 'value')).resolves.toBe('value')
  await expect(limiter.run(async () => { throw new Error('failed') })).rejects.toThrow('failed')
  await expect(limiter.run(() => { throw new Error('sync failure') })).rejects.toThrow('sync failure')
  await expect(limiter.run(async () => 'still serving')).resolves.toBe('still serving')
  expect(governor.snapshot()).toMatchObject({ active: 0, queued: 0 })
  void governor.dispose()
})

it('makes background work pause between tasks in gentle mode but not otherwise', async () => {
  const sampler = scripted()
  const governor = createResourceGovernor({ config: config({ sampleMs: 100, backgroundYieldMs: 50, minConcurrency: 2 }), sampler })
  const background = governor.limiter('background')
  const order: string[] = []
  await background.run(async () => { order.push('calm') })
  await vi.advanceTimersByTimeAsync(0)
  expect(governor.snapshot().active).toBe(0)
  sampler.next = BUSY
  await vi.advanceTimersByTimeAsync(400)
  expect(governor.snapshot().mode).toBe('gentle')
  const first = background.run(async () => { order.push('first') })
  const second = background.run(async () => { order.push('second') })
  await vi.advanceTimersByTimeAsync(0)
  expect(governor.snapshot()).toMatchObject({ active: 1, queued: 1 })
  expect(order).toEqual(['calm', 'first'])
  await vi.advanceTimersByTimeAsync(50)
  await Promise.all([first, second])
  expect(order).toEqual(['calm', 'first', 'second'])
  // With a zero pause the slot frees immediately even when gentle.
  const eager = createResourceGovernor({ config: config({ sampleMs: 100, backgroundYieldMs: 0 }), sampler })
  await vi.advanceTimersByTimeAsync(400)
  expect(eager.snapshot().mode).toBe('gentle')
  await eager.limiter('background').run(async () => undefined)
  await vi.advanceTimersByTimeAsync(0)
  expect(eager.snapshot().active).toBe(0)
  void eager.dispose()
  void governor.dispose()
})

it('does not mistake slow tasks for a saturated disk: duration is not a signal', async () => {
  const sampler = scripted()
  const governor = createResourceGovernor({ config: config({ sampleMs: 100 }), sampler })
  const limiter = governor.limiter('foreground')
  const runFor = async (ms: number): Promise<void> => {
    const pending = limiter.run(() => new Promise<void>(resolve => setTimeout(resolve, ms)))
    await vi.advanceTimersByTimeAsync(ms)
    await pending
  }
  await runFor(1)
  await vi.advanceTimersByTimeAsync(100)
  await runFor(500)
  await vi.advanceTimersByTimeAsync(100)
  expect(governor.snapshot().limit).toBe(16)
  void governor.dispose()
})

it('lets optional work wait for a calm moment, bounded by a timeout', async () => {
  const sampler = scripted()
  const governor = createResourceGovernor({ config: config({ sampleMs: 100 }), sampler })
  await expect(governor.whenCalm(1000)).resolves.toBeUndefined()
  sampler.next = BUSY
  await vi.advanceTimersByTimeAsync(400)
  expect(governor.snapshot().mode).toBe('gentle')
  let calm = false
  const waiting = governor.whenCalm(10_000).then(() => { calm = true })
  await vi.advanceTimersByTimeAsync(200)
  expect(calm).toBe(false)
  sampler.next = IDLE
  await vi.advanceTimersByTimeAsync(1000)
  await waiting
  expect(calm).toBe(true)
  sampler.next = BUSY
  await vi.advanceTimersByTimeAsync(400)
  const timedOut = governor.whenCalm(300)
  await vi.advanceTimersByTimeAsync(300)
  await expect(timedOut).resolves.toBeUndefined()
  void governor.dispose()
})

it('stops sampling once disposed', async () => {
  const sampler = scripted()
  const sample = vi.spyOn(sampler, 'sample')
  const governor = createResourceGovernor({ config: config({ sampleMs: 100 }), sampler })
  await vi.advanceTimersByTimeAsync(250)
  expect(sample).toHaveBeenCalledTimes(2)
  void governor.dispose()
  await vi.advanceTimersByTimeAsync(1000)
  expect(sample).toHaveBeenCalledTimes(2)
})

it('samples the host by default', () => {
  const governor = createResourceGovernor({ config: config() })
  expect(governor.snapshot().limit).toBe(16)
  void governor.dispose()
})

it('rejects queued and later tasks on disposal, lets running ones finish, and settles when none run', async () => {
  const governor = createResourceGovernor({ config: config({ maxConcurrency: 1, minConcurrency: 1, sampleMs: 1000 }), sampler: scripted() })
  const limiter = governor.limiter('foreground')
  const release: PromiseWithResolvers<void> = Promise.withResolvers()
  const running = limiter.run(async () => { await release.promise; return 'finished' })
  const queuedForeground = limiter.run(async () => 'never')
  const queuedBackground = governor.limiter('background').run(async () => 'never')
  const calm = governor.whenCalm(1000)
  await vi.advanceTimersByTimeAsync(0)
  let settled = false
  const disposal = governor.dispose().then(() => { settled = true })
  await expect(queuedForeground).rejects.toThrow('resource governor disposed')
  await expect(queuedBackground).rejects.toThrow('resource governor disposed')
  await expect(limiter.run(async () => 'late')).rejects.toThrow('resource governor disposed')
  await vi.advanceTimersByTimeAsync(0)
  expect(settled).toBe(false)
  release.resolve()
  await expect(running).resolves.toBe('finished')
  await disposal
  await calm
  expect(settled).toBe(true)
  await expect(governor.dispose()).resolves.toBeUndefined()
})

it('derives CPU use from the change in cumulative core times and clamps odd readings', () => {
  const readings = [
    { idle: 100, total: 200 },
    { idle: 150, total: 300 },
    // No time elapsed between readings: report idle rather than divide by zero.
    { idle: 150, total: 300 },
    // More idle time than elapsed time, then idle time running backwards: stay within 0-1.
    { idle: 450, total: 400 },
    { idle: 350, total: 500 },
  ]
  let index = 0
  const sampler = createHostSampler(() => readings[Math.min(index++, readings.length - 1)] as { idle: number; total: number })
  expect(sampler.sample().cpu).toBeCloseTo(0.5)
  expect(sampler.sample().cpu).toBe(0)
  expect(sampler.sample().cpu).toBe(0)
  expect(sampler.sample().cpu).toBe(1)
  sampler.dispose()
})

it('starts background work only while no foreground work is running or waiting', async () => {
  const governor = createResourceGovernor({ config: config({ maxConcurrency: 8, minConcurrency: 1, sampleMs: 1000 }), sampler: scripted() })
  const foreground = governor.limiter('foreground')
  const background = governor.limiter('background')
  const events: string[] = []
  const hold: PromiseWithResolvers<void> = Promise.withResolvers()
  const first = foreground.run(async () => { events.push('f1'); await hold.promise })
  await vi.advanceTimersByTimeAsync(0)
  const queued = background.run(async () => { events.push('b1') })
  const second = foreground.run(async () => { events.push('f2') })
  await vi.advanceTimersByTimeAsync(0)
  // Free slots exist, yet the background task waits for the foreground work to drain.
  expect(governor.snapshot()).toMatchObject({ active: 1, queued: 1 })
  expect(events).toEqual(['f1', 'f2'])
  hold.resolve()
  await Promise.all([first, second, queued])
  expect(events).toEqual(['f1', 'f2', 'b1'])
  void governor.dispose()
})
