function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const overflowY = getComputedStyle(parent).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return parent
  }
  return null
}

/**
 * Keep an element at the same viewport offset while the content around it
 * grows or shrinks, so expanding a row never moves what the reader is looking at.
 * Stops early when the reader scrolls on their own.
 * @param anchor - element whose viewport position is held.
 * @param durationMs - how long layout is expected to keep changing.
 */
export function pinDuringLayout(anchor: HTMLElement, durationMs = 320): void {
  const scroller = scrollParent(anchor)
  if (scroller === null || typeof requestAnimationFrame !== 'function') return
  const top = anchor.getBoundingClientRect().top
  const start = performance.now()
  let cancelled = false
  const cancel = () => { cancelled = true }
  scroller.addEventListener('wheel', cancel, { once: true, passive: true })
  scroller.addEventListener('touchmove', cancel, { once: true, passive: true })
  const step = (now: number) => {
    if (cancelled || !anchor.isConnected || now - start > durationMs) {
      scroller.removeEventListener('wheel', cancel)
      scroller.removeEventListener('touchmove', cancel)
      return
    }
    const delta = anchor.getBoundingClientRect().top - top
    if (Math.abs(delta) > 0.5) scroller.scrollTop += delta
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
