/**
 * Adaptive resource governor: decides how many filesystem tasks may run at
 * once, and how hard optional background work may push, from what the machine
 * and this process are doing right now.
 *
 * Three signals feed one control loop: CPU use across all cores, event-loop
 * delay of this process, and free memory. Any of them saying "busy" halves the
 * concurrency; all of them calm for a sample grows it back one step (additive
 * increase, multiplicative decrease). Task duration is deliberately not a
 * signal: governed tasks range from a directory listing to a file copy, so a
 * slow average says what was queued, not that the disk is saturated. Tasks come in two
 * priorities: foreground work a user is waiting for, and background work
 * (standby copies, hash seeding) that gets at most half the slots, runs only
 * while no foreground task is running or waiting, and pauses between tasks
 * while the machine is under pressure.
 *
 * @module
 */

import { cpus, freemem, totalmem } from 'node:os'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { IoLimiter } from '@eddym06/traceagent-workspace-branch-view'

/** Who is waiting for the task's result. */
export type IoPriority = 'foreground' | 'background'

/** How much parallelism the governor currently allows. */
export type GovernorMode = 'fast' | 'steady' | 'gentle'

/** Tuning for the governor; every field is optional and validated by {@link resolveResourceConfig}. */
export interface ResourceConfig {
  /** Most filesystem tasks running at once when the machine is idle. */
  maxConcurrency?: number
  /** Fewest kept running under pressure; enough that a user's wait on the disk is not stretched. */
  minConcurrency?: number
  /** Share of CPU time (0–1, all cores) above which the machine counts as busy. */
  busyCpu?: number
  /** 99th percentile event-loop delay, in milliseconds, above which this process counts as starved. */
  busyLoopLagMs?: number
  /** Free-memory share (0–1) below which the machine counts as short of memory. */
  lowMemoryFraction?: number
  /** Sampling period in milliseconds. */
  sampleMs?: number
  /** Pause between background tasks, in milliseconds, while in gentle mode. */
  backgroundYieldMs?: number
}

/** Resource limits with every default filled in. */
export type ResolvedResourceConfig = Readonly<Required<ResourceConfig>>

/** Defaults applied when a field is omitted. */
export const RESOURCE_DEFAULTS: ResolvedResourceConfig = Object.freeze({
  maxConcurrency: 16,
  minConcurrency: 4,
  busyCpu: 0.85,
  busyLoopLagMs: 80,
  lowMemoryFraction: 0.1,
  sampleMs: 500,
  backgroundYieldMs: 25,
})

/**
 * Judge a raw resource configuration once, at load, and fill in defaults.
 *
 * @param config - raw `resources` configuration; omission uses the defaults.
 * @param path - prefix naming the configuration location in thrown messages.
 * @returns the frozen, fully resolved configuration.
 * @throws when a field is not a number in its valid range, or the minimum exceeds the maximum.
 */
export function resolveResourceConfig(config: ResourceConfig | undefined, path: string): ResolvedResourceConfig {
  const resolved: Required<ResourceConfig> = { ...RESOURCE_DEFAULTS, ...config }
  if (config !== undefined) {
    for (const key of Object.keys(config)) {
      if (!Object.hasOwn(RESOURCE_DEFAULTS, key)) throw new Error(`${path}.${key} is not a resource option`)
    }
  }
  const integer = (key: 'maxConcurrency' | 'minConcurrency'): void => {
    if (!Number.isInteger(resolved[key]) || resolved[key] < 1) throw new Error(`${path}.${key} must be a positive integer`)
  }
  const fraction = (key: 'busyCpu' | 'lowMemoryFraction'): void => {
    if (!Number.isFinite(resolved[key]) || resolved[key] <= 0 || resolved[key] >= 1) throw new Error(`${path}.${key} must be greater than 0 and less than 1`)
  }
  const positive = (key: 'busyLoopLagMs' | 'sampleMs'): void => {
    if (!Number.isFinite(resolved[key]) || resolved[key] <= 0) throw new Error(`${path}.${key} must be a positive number`)
  }
  integer('maxConcurrency')
  integer('minConcurrency')
  fraction('busyCpu')
  fraction('lowMemoryFraction')
  positive('busyLoopLagMs')
  positive('sampleMs')
  if (!Number.isFinite(resolved.backgroundYieldMs) || resolved.backgroundYieldMs < 0) throw new Error(`${path}.backgroundYieldMs must be zero or a positive number`)
  if (resolved.minConcurrency > resolved.maxConcurrency) throw new Error(`${path}.minConcurrency must be less than or equal to maxConcurrency`)
  return Object.freeze(resolved)
}

/** What the machine and this process were doing during one sampling period. */
export interface PressureSample {
  /** Share of CPU time all cores spent busy (0–1). */
  cpu: number
  /** 99th percentile event-loop delay, in milliseconds. */
  loopLagMs: number
  /** Free memory as a share of total (0–1). */
  freeMemory: number
}

/** A source of {@link PressureSample}s. */
export interface PressureSampler {
  /** Measure the period since the previous call. */
  sample(): PressureSample
  /** Release any native resources. */
  dispose(): void
}

type Pressure = 'busy' | 'calm' | 'steady'

/**
 * Classify a period. Any single signal over its limit is busy; calm needs all
 * of them comfortably under; everything between holds the current level.
 *
 * @param sample - machine and process measurements.
 * @param config - resolved thresholds.
 * @returns the pressure level.
 */
export function assessPressure(sample: PressureSample, config: ResolvedResourceConfig): Pressure {
  if (sample.cpu >= config.busyCpu || sample.loopLagMs >= config.busyLoopLagMs || sample.freeMemory <= config.lowMemoryFraction) return 'busy'
  const comfortable = sample.cpu < config.busyCpu * 0.6
    && sample.loopLagMs < config.busyLoopLagMs * 0.4
    && sample.freeMemory > config.lowMemoryFraction * 2
  return comfortable ? 'calm' : 'steady'
}

/**
 * Next concurrency limit: halve under pressure, grow one eighth of the range
 * when calm, hold otherwise.
 *
 * @param limit - current limit.
 * @param pressure - assessed pressure.
 * @param config - resolved bounds.
 * @returns the new limit within `[minConcurrency, maxConcurrency]`.
 */
export function nextLimit(limit: number, pressure: Pressure, config: ResolvedResourceConfig): number {
  if (pressure === 'busy') return Math.max(config.minConcurrency, Math.floor(limit / 2))
  if (pressure === 'calm') return Math.min(config.maxConcurrency, limit + Math.max(1, Math.ceil(config.maxConcurrency / 8)))
  return limit
}

/**
 * The mode a limit corresponds to within its bounds.
 * @param limit - configured resource limit.
 * @param config - resolved plugin configuration.
 * @returns the mode a limit corresponds to within its bounds.
 */
export function modeForLimit(limit: number, config: ResolvedResourceConfig): GovernorMode {
  if (limit >= config.maxConcurrency * 0.75) return 'fast'
  if (limit <= Math.max(config.minConcurrency, config.maxConcurrency * 0.25)) return 'gentle'
  return 'steady'
}

/** Cumulative CPU time across all cores, in the unit the OS reports. */
export interface CpuTotals {
  idle: number
  total: number
}

/** Read the cumulative CPU times of every core. */
function hostCpuTotals(): CpuTotals {
  let idle = 0
  let total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { idle, total }
}

/**
 * Sample the real machine: CPU from the change in per-core times, event-loop
 * delay from a histogram that is reset every period, memory from the OS.
 *
 * @param readCpu - reads cumulative CPU times; replaceable so the arithmetic can be tested.
 * @returns a sampler; the first sample covers the period since creation.
 */
export function createHostSampler(readCpu: () => CpuTotals = hostCpuTotals): PressureSampler {
  const loop = monitorEventLoopDelay({ resolution: 10 })
  loop.enable()
  let previous = readCpu()
  return {
    sample() {
      const now = readCpu()
      const total = now.total - previous.total
      const cpu = total <= 0 ? 0 : 1 - (now.idle - previous.idle) / total
      previous = now
      const loopLagMs = loop.count === 0 ? 0 : loop.percentile(99) / 1e6
      loop.reset()
      return { cpu: Math.min(1, Math.max(0, cpu)), loopLagMs, freeMemory: freemem() / totalmem() }
    },
    dispose() { loop.disable() },
  }
}

/** A point-in-time view of the governor for diagnostics. */
export interface GovernorSnapshot {
  mode: GovernorMode
  /** Tasks allowed to run at once right now. */
  limit: number
  /** Tasks running right now. */
  active: number
  /** Tasks waiting for a slot. */
  queued: number
  /** The latest sample, once one was taken. */
  sample?: PressureSample
}

/** Keeps checkpoint work within the configured resource limits. */
export interface ResourceGovernor {
  /**
   * A limiter drawing on the governor's shared budget.
   * @param priority - `foreground` work is admitted first and may use every slot; `background` work uses
   *   at most half and only while no foreground work is running or queued.
   * @returns the limiter.
   */
  limiter(priority: IoPriority): IoLimiter
  /** Current mode, limit, and load. */
  snapshot(): GovernorSnapshot
  /**
   * Wait for a moment when the machine is not in gentle mode.
   * @param maxWaitMs - longest wait; the promise resolves then regardless.
   */
  whenCalm(maxWaitMs: number): Promise<void>
  /**
   * Stop sampling and release the sampler. Tasks still waiting for a slot, and
   * any submitted later, are rejected; tasks already running finish.
   * @returns a promise that settles once no task is running.
   */
  dispose(): Promise<void>
}

/** Options for creating a resource governor. */
export interface ResourceGovernorOptions {
  config: ResolvedResourceConfig
  /** Source of pressure samples; defaults to the host. */
  sampler?: PressureSampler
  /** Called when the mode changes, e.g. to log it. */
  onModeChange?: (mode: GovernorMode, snapshot: GovernorSnapshot) => void
}

interface Waiter {
  priority: IoPriority
  start(): void
  cancel(error: Error): void
}

/**
 * Create a governor and start sampling. Sampling timers never keep the process alive.
 *
 * @param options - resolved configuration, optional sampler and mode callback.
 * @returns the governor.
 */
export function createResourceGovernor(options: ResourceGovernorOptions): ResourceGovernor {
  const { config } = options
  const sampler = options.sampler ?? createHostSampler()
  let limit = config.maxConcurrency
  let mode = modeForLimit(limit, config)
  let active = 0
  let activeForeground = 0
  let activeBackground = 0
  let lastSample: PressureSample | undefined
  const queues: Record<IoPriority, Waiter[]> = { foreground: [], background: [] }
  const calmWaiters: Array<() => void> = []
  const quiescent: Array<() => void> = []
  let disposed = false

  const backgroundCap = (): number => Math.max(1, Math.floor(limit / 2))
  const snapshot = (): GovernorSnapshot => ({
    mode, limit, active, queued: queues.foreground.length + queues.background.length,
    ...lastSample === undefined ? {} : { sample: lastSample },
  })

  function admit(): void {
    while (active < limit) {
      const foreground = queues.foreground.shift()
      if (foreground !== undefined) {
        active += 1
        activeForeground += 1
        foreground.start()
      } else if (activeForeground === 0 && activeBackground < backgroundCap() && queues.background.length > 0) {
        const background = queues.background.shift() as Waiter
        active += 1
        activeBackground += 1
        background.start()
      } else {
        return
      }
    }
  }

  function release(priority: IoPriority): void {
    active -= 1
    if (priority === 'background') activeBackground -= 1
    else activeForeground -= 1
    admit()
    if (disposed && active === 0) for (const resolve of quiescent.splice(0)) resolve()
  }

  function tick(): void {
    lastSample = sampler.sample()
    limit = nextLimit(limit, assessPressure(lastSample, config), config)
    const next = modeForLimit(limit, config)
    if (next !== mode) {
      mode = next
      options.onModeChange?.(mode, snapshot())
    }
    if (mode !== 'gentle') for (const resolve of calmWaiters.splice(0)) resolve()
    admit()
  }

  const timer = setInterval(tick, config.sampleMs)
  timer.unref()

  return {
    limiter(priority) {
      return {
        run<T>(task: () => Promise<T>): Promise<T> {
          return new Promise<T>((resolve, reject) => {
            if (disposed) {
              reject(new Error('resource governor disposed'))
              return
            }
            queues[priority].push({
              priority,
              cancel: reject,
              start() {
                Promise.resolve().then(task).then(resolve, reject).finally(() => {
                  if (priority === 'background' && mode === 'gentle' && config.backgroundYieldMs > 0) {
                    const pause = setTimeout(() => { release(priority) }, config.backgroundYieldMs)
                    pause.unref()
                  } else {
                    release(priority)
                  }
                })
              },
            })
            admit()
          })
        },
      }
    },
    snapshot,
    whenCalm(maxWaitMs) {
      if (mode !== 'gentle') return Promise.resolve()
      return new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, maxWaitMs)
        timeout.unref()
        calmWaiters.push(() => { clearTimeout(timeout); resolve() })
      })
    },
    dispose() {
      disposed = true
      clearInterval(timer)
      sampler.dispose()
      for (const queue of Object.values(queues)) for (const waiter of queue.splice(0)) waiter.cancel(new Error('resource governor disposed'))
      for (const resolve of calmWaiters.splice(0)) resolve()
      return active === 0 ? Promise.resolve() : new Promise<void>((resolve) => { quiescent.push(resolve) })
    },
  }
}
