import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'

/** Kind of the follow-up offer node, which the next-actions plugin declares on the Chat node map. */
const OFFER_KIND = 'next-actions'

function turnOfNode(node: ChatNode | undefined): number {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : -1
}

/**
 * Move each Turn's follow-up offers to the end of that Turn, before its tail. An offer is recorded when the
 * model calls the tool, but the model closes the Turn with a text step after the tool result, so by sequence
 * the card would sit above the closing message instead of last.
 * @param order - Chat node keys in display order.
 * @param nodeStore - lookup for each key's node.
 * @returns `order` itself when no offer needs to move, otherwise a reordered copy.
 */
export function placeOffersLast(order: readonly string[], nodeStore: Pick<ChatNodeStore, 'get'>): readonly string[] {
  const placed: string[] = []
  let held: string[] = []
  let heldTurn = -1
  let moved = false
  for (const key of order) {
    const node = nodeStore.get(key) as ChatNode | undefined
    const turn = turnOfNode(node)
    if (held.length > 0 && (turn !== heldTurn || node?.kind === 'turn-tail')) {
      placed.push(...held)
      held = []
    }
    if ((node?.kind as string | undefined) === OFFER_KIND) {
      held.push(key)
      heldTurn = turn
      moved = true
      continue
    }
    placed.push(key)
  }
  placed.push(...held)
  return moved ? placed : order
}
