import { useSyncExternalStore } from 'react'

/** Subscribe to the frame's published presentation, which changes only through the root element's `data-presentation`. */
function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-presentation'] })
  return () => { observer.disconnect() }
}

/**
 * Whether the app frame currently shows its phone presentation (`html[data-presentation='mobile']`, written by the
 * layout plugin). Components that render a different tree on phones read this; styling alone uses the attribute in CSS.
 * @returns true in the mobile presentation.
 */
export function useMobilePresentation(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.presentation === 'mobile',
    /* v8 ignore next -- server snapshot; the client bundle never renders on a server. */
    () => false,
  )
}
