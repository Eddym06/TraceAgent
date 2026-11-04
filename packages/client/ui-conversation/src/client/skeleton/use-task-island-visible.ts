import { useEffect, useState } from 'react'

const ISLAND = '[data-task-island]'
const SCROLL = '[data-conversation-scroll]'
/** Share of the island that must be on screen to count as visible. */
const VISIBLE_RATIO = 0.6

/**
 * Whether the chat's task island is on screen in the conversation scroll area.
 * The plan strip above the composer uses this to step aside while the full list is in view, so the
 * same plan is never drawn twice at once. Reports false without IntersectionObserver or a scroll area.
 * @returns true while at least one task island is mostly visible.
 */
export function useTaskIslandVisible(): boolean {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>(SCROLL)
    if (scroller === null || typeof IntersectionObserver !== 'function') return
    const inView = new Set<Element>()
    const watched = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) inView.add(entry.target)
        else inView.delete(entry.target)
      }
      setVisible(inView.size > 0)
    }, { root: scroller, threshold: VISIBLE_RATIO })
    let frame = 0
    const sync = (): void => {
      const current = new Set(scroller.querySelectorAll(ISLAND))
      for (const element of current) {
        if (watched.has(element)) continue
        watched.add(element)
        observer.observe(element)
      }
      for (const element of [...watched]) {
        if (current.has(element)) continue
        watched.delete(element)
        inView.delete(element)
        observer.unobserve(element)
      }
      setVisible(inView.size > 0)
    }
    const schedule = (): void => {
      if (frame !== 0) return
      frame = requestAnimationFrame(() => {
        frame = 0
        sync()
      })
    }
    sync()
    const mutations = new MutationObserver(schedule)
    mutations.observe(scroller, { childList: true, subtree: true })
    return () => {
      mutations.disconnect()
      observer.disconnect()
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [])
  return visible
}
