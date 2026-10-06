import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { ChatConversationViewNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'

function sameNodes(
  left: readonly (ChatConversationViewNode | undefined)[],
  right: readonly (ChatConversationViewNode | undefined)[],
): boolean {
  return left.length === right.length && left.every((node, index) => node === right[index])
}

/**
 * Subscribe to a fixed list of Chat nodes by key. The returned array keeps its
 * identity until a member node is replaced, so it can drive memoized derivations.
 * @param nodeStore - live per-key node reader.
 * @param keys - ordered node keys to follow.
 * @returns the currently materialized nodes, in key order.
 */
export function useActivityNodes(
  nodeStore: ChatNodeStore,
  keys: readonly string[],
): readonly ChatConversationViewNode[] {
  const cache = useRef<readonly ChatConversationViewNode[]>([])
  const subscribe = useCallback((listener: () => void) => {
    const unsubscribers = keys.map(key => nodeStore.source(key).subscribe(listener))
    return () => { for (const unsubscribe of unsubscribers) unsubscribe() }
  }, [nodeStore, keys])
  const getSnapshot = useCallback(() => {
    const next = keys.flatMap(key => nodeStore.get(key) ?? [])
    if (sameNodes(cache.current, next)) return cache.current
    cache.current = next
    return next
  }, [nodeStore, keys])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
