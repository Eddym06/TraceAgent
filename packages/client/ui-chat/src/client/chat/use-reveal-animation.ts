import { useEffect, useRef, type RefObject } from 'react'

const REVEAL_MS = 220

/**
 * Animate an element's height and opacity when it goes from hidden to shown.
 * Skipped on first mount, without the Web Animations API, and under reduced motion.
 * @param ref - the element that gets revealed.
 * @param hidden - whether the element is currently hidden.
 */
export function useRevealAnimation(ref: RefObject<HTMLElement | null>, hidden: boolean): void {
  const wasHidden = useRef(hidden)
  useEffect(() => {
    const element = ref.current
    const revealed = wasHidden.current && !hidden
    wasHidden.current = hidden
    if (!revealed || element === null || typeof element.animate !== 'function') return
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const height = element.offsetHeight
    if (height === 0) return
    element.animate([
      { height: '0px', opacity: 0, overflow: 'hidden' },
      { height: `${height}px`, opacity: 1, overflow: 'hidden' },
    ], { duration: REVEAL_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
  }, [ref, hidden])
}
