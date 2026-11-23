import { useEffect, useRef, type RefObject } from 'react'

const REVEAL_MS = 240
const STAGGER_MS = 24
const MAX_STAGGER_MS = 144

/**
 * Animate an element's height, vertical slide, and opacity when it goes from hidden to shown.
 * Skipped on first mount, without the Web Animations API, and under reduced motion.
 * @param ref - the element that gets revealed.
 * @param hidden - whether the element is currently hidden.
 * @param index - zero-based position within the revealed process segment for subtle staggering.
 */
export function useRevealAnimation(ref: RefObject<HTMLElement | null>, hidden: boolean, index = 0): void {
  const wasHidden = useRef(hidden)
  useEffect(() => {
    const element = ref.current
    const revealed = wasHidden.current && !hidden
    wasHidden.current = hidden
    if (!revealed || element === null || typeof element.animate !== 'function') return
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const height = element.offsetHeight
    if (height === 0) return
    const delay = Math.min(Math.max(0, index) * STAGGER_MS, MAX_STAGGER_MS)
    element.animate([
      { height: '0px', opacity: 0, transform: 'translateY(-4px)', overflow: 'hidden' },
      { height: `${height}px`, opacity: 1, transform: 'translateY(0)', overflow: 'hidden' },
    ], {
      duration: REVEAL_MS,
      delay,
      fill: 'backwards',
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
    })
  }, [ref, hidden, index])
}
