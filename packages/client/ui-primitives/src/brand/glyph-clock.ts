/**
 * One shared animation clock for every glyph on the page. Each glyph used to
 * need its own `requestAnimationFrame` loop that ran for as long as the page
 * lived; here a single loop serves all subscribers, stops when none are left and
 * pauses while the tab is hidden.
 */

/** Browser hooks the clock depends on; replaceable so tests can drive time. */
export interface ClockScheduler {
  request(callback: (now: number) => void): number
  cancel(handle: number): void
  isHidden(): boolean
  /** Call `onChange` whenever the page becomes hidden or visible; returns the unsubscribe. */
  onVisibilityChange(onChange: () => void): () => void
}

/** A frame clock that fans one animation loop out to many subscribers. */
export interface FrameClock {
  /**
   * Call `callback` on every animation frame until the returned function is called.
   * @param callback - receives the frame's `DOMHighResTimeStamp`.
   * @returns the unsubscribe function.
   */
  subscribe(callback: (now: number) => void): () => void
}

const browserScheduler: ClockScheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: (handle) => { cancelAnimationFrame(handle) },
  isHidden: () => typeof document !== 'undefined' && document.hidden,
  onVisibilityChange: (onChange) => {
    document.addEventListener('visibilitychange', onChange)
    return () => { document.removeEventListener('visibilitychange', onChange) }
  },
}

/**
 * Create a frame clock.
 * @param scheduler - the browser hooks; defaults to the real ones.
 * @returns the clock.
 */
export function createFrameClock(scheduler: ClockScheduler = browserScheduler): FrameClock {
  const subscribers = new Set<(now: number) => void>()
  let handle: number | undefined
  let stopVisibility: (() => void) | undefined

  const schedule = (): void => {
    if (handle !== undefined || subscribers.size === 0 || scheduler.isHidden()) return
    handle = scheduler.request(frame)
  }
  const frame = (now: number): void => {
    handle = undefined
    for (const callback of [...subscribers]) {
      try {
        callback(now)
      } catch (error) {
        // One failing glyph must not stop the loop for every other glyph; the error still surfaces, outside the loop.
        queueMicrotask(() => { throw error })
      }
    }
    schedule()
  }
  const onVisibility = (): void => {
    if (scheduler.isHidden()) {
      if (handle !== undefined) scheduler.cancel(handle)
      handle = undefined
    } else {
      schedule()
    }
  }

  return {
    subscribe(callback) {
      subscribers.add(callback)
      stopVisibility ??= scheduler.onVisibilityChange(onVisibility)
      schedule()
      return () => {
        subscribers.delete(callback)
        if (subscribers.size > 0) return
        if (handle !== undefined) scheduler.cancel(handle)
        handle = undefined
        stopVisibility?.()
        stopVisibility = undefined
      }
    },
  }
}

/** The clock every glyph on the page shares. */
export const glyphClock: FrameClock = createFrameClock()
