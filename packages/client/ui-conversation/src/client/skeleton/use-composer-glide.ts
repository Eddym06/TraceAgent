import { useLayoutEffect, useRef } from 'react'

const GLIDE_MS = 460

/**
 * Glide the composer card from the centred hero position to the docked position
 * when a blank session receives its first turn (FLIP: measure, switch layout,
 * animate the difference back to zero). Runs after every commit, but it only reads
 * the card's position while the hero is on screen or on the commit that leaves it:
 * a docked composer re-renders on every keystroke and streamed delta, and reading a
 * rect there forces a layout of the whole conversation each time.
 * Skipped without the Web Animations API and under reduced motion.
 * @param phase - the conversation phase the root renders.
 */
export function useComposerGlide(phase: 'settling' | 'hero' | 'active'): void {
  const heroRect = useRef<DOMRect | null>(null)
  const previous = useRef(phase)
  useLayoutEffect(() => {
    if (phase !== 'hero' && previous.current !== 'hero') {
      previous.current = phase
      heroRect.current = null
      return
    }
    const card = document.querySelector<HTMLElement>('[data-conversation-scroll] [data-composer-card]')
    const rect = card?.getBoundingClientRect() ?? null
    const from = heroRect.current
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (previous.current === 'hero' && phase === 'active' && card !== null && rect !== null && from !== null
      && typeof card.animate === 'function' && !reduced) {
      const dx = from.left - rect.left
      const dy = from.top - rect.top
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        card.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
          { duration: GLIDE_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        )
      }
    }
    previous.current = phase
    heroRect.current = phase === 'hero' ? rect : null
  })
}
