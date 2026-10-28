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

const OPEN_MS = 560
const CLOSE_MS = 280

/**
 * How long the panel waits for the browser to report the closing animation finished
 * before it unmounts anyway. A background tab can hold animations back, and a close
 * must never leave the dialog stuck on screen.
 */
export const CLOSE_FALLBACK_MS = CLOSE_MS + 320
const MASK_MS = 320
const CONTENT_DELAY_MS = 180
const CONTENT_MS = 300

/** Overshoots a little at the end, so the panel settles with a bounce. */
const SPRING = 'cubic-bezier(0.34, 1.28, 0.64, 1)'
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const EASE_IN = 'cubic-bezier(0.5, 0, 0.75, 0)'

const PANEL_RADIUS = '32px'
/** Larger than half the panel, so at bubble scale it is a circle. */
const BUBBLE_RADIUS = '400px'
/** Scale at which the panel is no bigger than the button it comes from. */
const BUBBLE_SCALE = 0.06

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
 * The panel's transform while it is a bubble at the button.
 * @param origin - the button's centre; without one the panel only shrinks a little.
 * @returns a CSS transform.
 */
function bubble(origin: BubbleOrigin | undefined): string {
  if (origin === undefined) return 'scale(0.94)'
  const dx = origin.x - window.innerWidth / 2
  const dy = origin.y - window.innerHeight / 2
  return `translate(${dx}px, ${dy}px) scale(${BUBBLE_SCALE})`
}

/**
 * Open the panel out of the button.
 * @param panel - the dialog surface.
 * @param mask - the dimmed layer behind it.
 * @param origin - the button's centre in viewport pixels, or `undefined` when something else opened it.
 */
export function playOpen(panel: HTMLElement, mask: HTMLElement, origin: BubbleOrigin | undefined): void {
  if (!motionAllowed(panel)) return
  panel.animate(
    [
      { transform: bubble(origin), opacity: 0, borderRadius: origin === undefined ? PANEL_RADIUS : BUBBLE_RADIUS },
      { opacity: 1, offset: 0.2 },
      { transform: 'none', opacity: 1, borderRadius: PANEL_RADIUS },
    ],
    { duration: OPEN_MS, easing: SPRING, fill: 'backwards' },
  )
  mask.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MASK_MS, easing: EASE_OUT, fill: 'backwards' })
  // The content arrives after the bubble has taken shape, so it never shows squashed.
  for (const child of panel.children) {
    child.animate(
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: CONTENT_MS, delay: CONTENT_DELAY_MS, easing: EASE_OUT, fill: 'backwards' },
    )
  }
}

/**
 * Close the panel back into the button.
 * @param panel - the dialog surface.
 * @param mask - the dimmed layer behind it.
 * @param origin - the button's centre in viewport pixels, or `undefined`.
 * @returns the panel's animation, to wait on before unmounting; `undefined` when nothing will animate
 *   and the caller should close at once.
 */
export function playClose(panel: HTMLElement, mask: HTMLElement, origin: BubbleOrigin | undefined): Animation | undefined {
  if (!motionAllowed(panel)) return undefined
  mask.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS, easing: EASE_OUT, fill: 'forwards' })
  return panel.animate(
    [
      { transform: 'none', opacity: 1, borderRadius: PANEL_RADIUS },
      { transform: bubble(origin), opacity: 0, borderRadius: origin === undefined ? PANEL_RADIUS : BUBBLE_RADIUS },
    ],
    { duration: CLOSE_MS, easing: EASE_IN, fill: 'forwards' },
  )
}
