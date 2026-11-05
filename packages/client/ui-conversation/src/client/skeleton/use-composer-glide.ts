import { useLayoutEffect, useRef } from 'react'

const GLIDE_MS = 460

/**
 * Glide the composer card from the centred hero position to the docked position
 * when a blank session receives its first turn (FLIP: measure, switch layout,
 * animate the difference back to zero). Runs after every commit; it only measures
 * while the hero is on screen and animates on the hero-to-active edge.
 * Skipped without the Web Animations API and under reduced motion.
 * @param phase - the conversation phase the root renders.
 */
export function useComposerGlide(phase: 'settling' | 'hero' | 'active'): void {
  const heroRect = useRef<DOMRect | null>(null)
  const previous = useRef(phase)
  useLayoutEffect(() => {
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
