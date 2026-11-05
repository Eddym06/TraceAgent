/**
 * Edge-light engine for glass surfaces. Every `[data-ta-lit]` element under `root` gets
 * `--ta-la`, the CSS conic angle (0deg = up, clockwise) from the element's centre toward the
 * pointer; the rim in `traceagent-brand.css` places its highlights and rotates its thin-film
 * colours with it, so each bubble is lit from the side that faces the light.
 *
 * Cost model: surfaces are discovered by one `querySelectorAll` per active frame and observed
 * with an IntersectionObserver, so only on-screen ones are measured. Frames are scheduled only
 * while the pointer moves, the content scrolls, or an angle is still easing; at rest nothing
 * runs. Angles ease along the shortest arc so the highlight glides instead of jumping.
 */

/** Light direction when the pointer is away: from the upper left. */
const REST_ANGLE = 315
const EASE = 0.22
const EPSILON = 0.15

function shortestArc(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180
}

/**
 * Starts tracking lit surfaces under `root`.
 * @param root - the conversation root that receives pointer and scroll events.
 * @returns a disposer that stops tracking and removes the listeners.
 */
export function trackLitSurfaces(root: HTMLElement): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => undefined
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const visible = new Set<HTMLElement>()
  const known = new WeakSet<HTMLElement>()
  const angles = new WeakMap<HTMLElement, number>()
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const element = entry.target as HTMLElement
      if (entry.isIntersecting) visible.add(element)
      else visible.delete(element)
    }
  })
  let raf: number | null = null
  let pointer: { x: number; y: number } | null = null

  const frame = () => {
    raf = null
    for (const element of root.querySelectorAll<HTMLElement>('[data-ta-lit]')) {
      if (known.has(element)) continue
      known.add(element)
      observer.observe(element)
    }
    let moving = false
    // Reads first, writes after: one layout pass for every surface.
    const updates: [HTMLElement, number][] = []
    for (const element of visible) {
      const current = angles.get(element) ?? REST_ANGLE
      let target = REST_ANGLE
      if (pointer !== null) {
        const box = element.getBoundingClientRect()
        const dx = pointer.x - (box.left + box.width / 2)
        const dy = pointer.y - (box.top + box.height / 2)
        target = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
      }
      const delta = shortestArc(current, target)
      if (Math.abs(delta) < EPSILON) {
        if (current !== target) updates.push([element, target])
        continue
      }
      moving = true
      updates.push([element, (current + delta * EASE + 360) % 360])
    }
    for (const [element, angle] of updates) {
      angles.set(element, angle)
      element.style.setProperty('--ta-la', `${angle.toFixed(1)}deg`)
    }
    if (moving) raf = requestAnimationFrame(frame)
  }
  const wake = () => {
    raf ??= requestAnimationFrame(frame)
  }
  const onMove = (event: PointerEvent) => {
    if (motion.matches) return
    pointer = { x: event.clientX, y: event.clientY }
    wake()
  }
  const onLeave = () => {
    pointer = null
    wake()
  }

  root.addEventListener('pointermove', onMove, { passive: true })
  root.addEventListener('pointerleave', onLeave)
  root.addEventListener('scroll', wake, { passive: true, capture: true })
  return () => {
    root.removeEventListener('pointermove', onMove)
    root.removeEventListener('pointerleave', onLeave)
    root.removeEventListener('scroll', wake, { capture: true })
    observer.disconnect()
    if (raf !== null) cancelAnimationFrame(raf)
  }
}
