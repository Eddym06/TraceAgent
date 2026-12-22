/**
 * `node:perf_hooks`: the worker's own high-resolution clock.
 */
import { notImplementedFail } from '../../notImplementedFail.ts'

const MODULE = 'node:perf_hooks'

/** Same clock object the worker global exposes. */
export const performance = globalThis.performance

/** Observation of performance entries has no consumer here. */
export const PerformanceObserver: typeof import('node:perf_hooks').PerformanceObserver
  = notImplementedFail(MODULE, 'PerformanceObserver')

/**
 * Event-loop delay histogram. A worker has no libuv loop to sample, so the
 * histogram stays empty: `count` is 0 and every percentile reads 0, which the
 * resource governor reads as "no measured lag".
 */
export class EventLoopDelayHistogram {
  /** Samples taken; always 0 in a worker. */
  readonly count = 0
  /** Smallest sampled delay in nanoseconds; 0 with no samples. */
  readonly min = 0
  /** Largest sampled delay in nanoseconds; 0 with no samples. */
  readonly max = 0
  /** Mean sampled delay in nanoseconds; 0 with no samples. */
  readonly mean = 0
  /** Standard deviation of the sampled delays; 0 with no samples. */
  readonly stddev = 0
  /** Samples above the histogram's highest trackable value; always 0. */
  readonly exceeds = 0
  /** Percentile to delay map; empty with no samples. */
  readonly percentiles = new Map<number, number>()

  /**
   * Starts sampling (nothing to sample in a worker).
   * @returns false, as Node does when the histogram was already enabled.
   */
  enable(): boolean {
    return false
  }

  /**
   * Stops sampling.
   * @returns false, as Node does when the histogram was not sampling.
   */
  disable(): boolean {
    return false
  }

  /** Clears samples; there are none. */
  reset(): void {
    // Nothing was recorded.
  }

  /**
   * A percentile of the recorded delays.
   * @returns 0: no delay is ever recorded.
   */
  percentile(): number {
    return 0
  }
}

/**
 * `monitorEventLoopDelay` for the worker: an always-empty histogram.
 * @returns a histogram that records nothing.
 */
export function monitorEventLoopDelay(): EventLoopDelayHistogram {
  return new EventLoopDelayHistogram()
}

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ./builtins.ts). */
export const __esModule = true

/**
 * The `node:perf_hooks` declarations this module stands in for. `performance`
 * keeps the worker's own clock: Node declares its clock with `nodeTiming`,
 * `timerify`, and event-loop utilization, none of which a browser `Performance`
 * object carries.
 */
type NodeFace = Partial<Omit<typeof import('node:perf_hooks'), 'performance' | 'monitorEventLoopDelay'>> & Record<'performance' | 'monitorEventLoopDelay', unknown>

/** CommonJS default export: the members `require()` hands a caller of this module. */
export default { performance, PerformanceObserver, monitorEventLoopDelay } satisfies NodeFace
