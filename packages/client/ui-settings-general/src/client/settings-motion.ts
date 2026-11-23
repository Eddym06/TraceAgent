/**
 * How the settings panel enters and leaves: it grows out of the button that was
 * pressed, like a bubble that opens, and shrinks back into it. The panel is
 * centred in the viewport, so the travel is the distance from the button to the
 * viewport centre and nothing has to be measured on the panel itself, which keeps
 * a close that interrupts an opening animation pointing at the right place.
 * Everything is `transform`, `opacity` and `border-radius` through the Web
 * Animations API; with no support for it, or with reduced motion requested, the
 * functions do nothing and the panel simply appears and disappears.
 */

/** Where the panel grows from and shrinks back to, in viewport pixels. */
export interface BubbleOrigin {
  readonly x: number
  readonly y: number
}

const OPEN_MS = 220
const CLOSE_MS = 160

/**
 * How long the panel waits for the browser to report the closing animation finished
 * before it unmounts anyway. A background tab can hold animations back, and a close
 * must never leave the dialog stuck on screen.
 */
export const CLOSE_FALLBACK_MS = CLOSE_MS + 180
const MASK_MS = 180

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'

/**
 * Whether the animation may run here.
 * @param element - any element; it must implement `animate`.
 * @returns false without the Web Animations API or when the user asked for reduced motion.
 */
function motionAllowed(element: Element): boolean {
  if (typeof element.animate !== 'function') return false
  return typeof matchMedia !== 'function' || !matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Open the panel smoothly with GPU-composited transform and opacity.
 * @param panel - the dialog surface.
 * @param mask - the dimmed layer behind it.
 * @param _origin - unused; kept for API compatibility.
 */
export function playOpen(panel: HTMLElement, mask: HTMLElement, _origin: BubbleOrigin | undefined): void {
  if (!motionAllowed(panel)) return
  panel.animate(
    [
      { transform: 'translateY(8px) scale(0.975)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: OPEN_MS, easing: EASE_OUT, fill: 'backwards' },
  )
  mask.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MASK_MS, easing: EASE_OUT, fill: 'backwards' })
}

/**
 * Close the panel smoothly with GPU-composited transform and opacity.
 * @param panel - the dialog surface.
 * @param mask - the dimmed layer behind it.
 * @param _origin - unused; kept for API compatibility.
 * @returns the panel's animation, to wait on before unmounting; `undefined` when nothing will animate
 *   and the caller should close at once.
 */
export function playClose(panel: HTMLElement, mask: HTMLElement, _origin: BubbleOrigin | undefined): Animation | undefined {
  if (!motionAllowed(panel)) return undefined
  mask.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS, easing: EASE_IN, fill: 'forwards' })
  return panel.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: 'translateY(6px) scale(0.98)', opacity: 0 },
    ],
    { duration: CLOSE_MS, easing: EASE_IN, fill: 'forwards' },
  )
}
