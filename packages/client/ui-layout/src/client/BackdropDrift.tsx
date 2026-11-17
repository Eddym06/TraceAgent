/**
 * Slow drift of the backdrop colour pools painted by `.driftLayer` (AppFrame.module.css).
 *
 * The pools travel 3 % of the frame over 48 s, roughly one CSS pixel per second. A CSS animation
 * advances that on every display refresh, which repaints a viewport-sized layer 165 times a
 * second on a high-refresh panel and makes every surface that samples the backdrop through
 * `backdrop-filter` re-sample it just as often. Four samples a second cover the same distance in
 * quarter-pixel steps, which is below the resolution of the motion, and leave the compositor idle
 * in between. Steps are rounded to whole device pixels so the layer is blitted instead of
 * resampled.
 *
 * The driver stops while the document is hidden and never starts under
 * `prefers-reduced-motion: reduce`. Either way the pools keep the position they reached, so the
 * artwork is still there; only its motion stops.
 */
import { useEffect, useRef } from 'react'
import css from './AppFrame.module.css'

/**
 * Milliseconds between transform updates. The pools move about 0.9 px/s, so four updates a second
 * step them a quarter of a CSS pixel: finer than the display can show, and a quarter of the
 * backdrop re-sampling an eight-per-second driver asks for.
 */
const TICK_MS = 250
/** One sweep of the pools, matching the 48 s the CSS animation used. */
const PERIOD_MS = 48_000
/** Half-travel of the pools, as a percentage of the layer box. */
const TRAVEL_X = 1.5
/** Vertical half-travel; the previous animation moved 1 % against 1.5 % horizontally. */
const TRAVEL_Y = 1

/**
 * One axis of a cubic Bézier easing curve anchored at 0 and 1.
 * @param s - curve parameter in 0..1.
 * @param p1 - first control point coordinate.
 * @param p2 - second control point coordinate.
 * @returns the coordinate at `s`.
 */
function curve(s: number, p1: number, p2: number): number {
  const inverse = 1 - s
  return 3 * inverse * inverse * s * p1 + 3 * inverse * s * s * p2 + s * s * s
}

/** Control points of the `ease-in-out` curve on the progress axis. */
const P1 = 0.42
const P2 = 0.58

/**
 * CSS `ease-in-out`, the curve the backdrop drift used before it became script-driven.
 * Newton's method on the progress axis: four fixed steps suffice for this curve, and skipping
 * the convergence test keeps the hot path branch-free.
 * @param t - progress in 0..1.
 * @returns eased progress in 0..1.
 */
export function easeInOut(t: number): number {
  let s = t
  for (let step = 0; step < 4; step += 1) {
    const inverse = 1 - s
    const error = curve(s, P1, P2) - t
    const slope = 3 * inverse * inverse * P1 + 6 * inverse * s * (P2 - P1) + 3 * s * s * (1 - P2)
    s = Math.min(1, Math.max(0, s - error / slope))
  }
  return curve(s, 0, 1)
}

/** The drifting artwork layer, mounted as the first child of the frame so it paints below the dots. */
export function BackdropDrift() {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const layer = ref.current
    /* v8 ignore next -- the ref is attached by effect time: the layer renders unconditionally. */
    if (layer === null) return
    // jsdom and node have no matchMedia; the artwork is decorative.
    if (typeof window.matchMedia !== 'function') return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = layer.offsetWidth
    let height = layer.offsetHeight
    let timer: number | null = null
    const origin = performance.now()

    const place = (now: number) => {
      // `alternate` over the sweep: forward to the far end, then back.
      const cycle = ((now - origin) % (PERIOD_MS * 2)) / PERIOD_MS
      const eased = easeInOut(cycle <= 1 ? cycle : 2 - cycle)
      const ratio = window.devicePixelRatio || 1
      const x = Math.round(((-TRAVEL_X + 2 * TRAVEL_X * eased) / 100) * width * ratio) / ratio
      const y = Math.round(((-TRAVEL_Y + 2 * TRAVEL_Y * eased) / 100) * height * ratio) / ratio
      layer.style.transform = `translate3d(${String(x)}px, ${String(y)}px, 0)`
    }

    const stop = () => {
      if (timer === null) return
      window.clearTimeout(timer)
      timer = null
      layer.style.willChange = ''
    }

    const tick = () => {
      place(performance.now())
      timer = window.setTimeout(tick, TICK_MS)
    }

    const sync = () => {
      if (motion.matches || document.visibilityState !== 'visible') {
        stop()
        return
      }
      if (timer !== null) return
      layer.style.willChange = 'transform'
      place(performance.now())
      timer = window.setTimeout(tick, TICK_MS)
    }

    const resize = new ResizeObserver(() => {
      width = layer.offsetWidth
      height = layer.offsetHeight
    })
    resize.observe(layer)
    sync()
    document.addEventListener('visibilitychange', sync)
    motion.addEventListener('change', sync)
    return () => {
      stop()
      resize.disconnect()
      document.removeEventListener('visibilitychange', sync)
      motion.removeEventListener('change', sync)
    }
  }, [])

  return <div ref={ref} className={css.driftLayer} aria-hidden="true" />
}
