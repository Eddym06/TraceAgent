import { useEffect, useState, type RefObject } from 'react'

/** How far outside the scrollport a row counts as near: one scrollport height above and below. */
const NEAR_MARGIN = '100% 0px'

type NearListener = (near: boolean) => void

/** One observer per scrollport serves every row in it. */
const observers = new WeakMap<Element, { observer: IntersectionObserver; listeners: Map<Element, NearListener> }>()

function watch(root: Element, target: Element, listener: NearListener): () => void {
  let entry = observers.get(root)
  if (entry === undefined) {
    const listeners = new Map<Element, NearListener>()
    const observer = new IntersectionObserver((records) => {
      for (const record of records) listeners.get(record.target)?.(record.isIntersecting)
    }, { root, rootMargin: NEAR_MARGIN })
    entry = { observer, listeners }
    observers.set(root, entry)
  }
  const { observer, listeners } = entry
  listeners.set(target, listener)
  observer.observe(target)
  return () => {
    observer.unobserve(target)
    listeners.delete(target)
  }
}

/**
 * Whether the element has come within one scrollport height of the conversation
 * scrollport. It stays true afterwards, so scrolling back does not rebuild what
 * the row already drew. Without `IntersectionObserver` (jsdom) it is true at once.
 * @param ref - the element to watch.
 * @param enabled - false skips watching, for a row that renders nothing.
 * @returns true once the element has been near the scrollport.
 */
export function useNearScrollport(ref: RefObject<Element | null>, enabled: boolean): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const target = ref.current
    if (near || !enabled || target === null) return undefined
    const root = target.closest('[data-conversation-scroll]')
    if (root === null) {
      setNear(true)
      return undefined
    }
    return watch(root, target, (isNear) => { if (isNear) setNear(true) })
  }, [ref, near, enabled])
  return near
}
