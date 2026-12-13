/**
 * Turns a later prompt ran again. The log keeps them; the transcript shows only
 * the run that replaced them.
 * @module
 */
import type {
  ConversationTimelineSnapshot,
} from '@eddym06/traceagent-client-ui-conversation/client'
import type { ChatConversationViewNode } from '../contract/chat-nodes.ts'

/** The turn number of a node, when it belongs to one. */
function turnOf(node: ChatConversationViewNode): number | undefined {
  const location = node.location
  return location.kind === 'turn' || location.kind === 'step' ? location.turn.turn : undefined
}

/**
 * Add to `hidden` the turns that these nodes' rewinding prompts replaced.
 * @param nodes - nodes that may carry a rewinding prompt.
 * @param hidden - turns already replaced; grows in place.
 * @returns whether the set grew.
 */
export function collectRewoundTurns(nodes: readonly ChatConversationViewNode[], hidden: Set<number>): boolean {
  const before = hidden.size
  for (const node of nodes) {
    if (node.kind !== 'user') continue
    const source = (node.data as { source?: { rewindTurn?: unknown } }).source
    const from = source?.rewindTurn
    const turn = turnOf(node)
    if (typeof from !== 'number' || turn === undefined) continue
    for (let replaced = from; replaced < turn; replaced += 1) hidden.add(replaced)
  }
  return hidden.size !== before
}

/**
 * Drop the nodes of replaced turns.
 * @param nodes - candidate nodes.
 * @param hidden - replaced turns.
 * @returns the same list when none is replaced, else the remaining nodes.
 */
export function withoutRewoundNodes<Node extends ChatConversationViewNode>(
  nodes: readonly Node[],
  hidden: ReadonlySet<number>,
): readonly Node[] {
  if (hidden.size === 0) return nodes
  return nodes.filter(node => !hidden.has(turnOf(node) ?? Number.NaN))
}

/**
 * Drop replaced turns from the timeline, so totals and undo actions skip them.
 * @param timeline - the Conversation timeline.
 * @param hidden - replaced turns.
 * @returns the same timeline when none is replaced, else a filtered copy.
 */
export function withoutRewoundTurns(
  timeline: ConversationTimelineSnapshot,
  hidden: ReadonlySet<number>,
): ConversationTimelineSnapshot {
  if (hidden.size === 0) return timeline
  return {
    turnOrder: timeline.turnOrder.filter(turn => !hidden.has(turn)),
    turns: new Map([...timeline.turns].filter(([turn]) => !hidden.has(turn))),
  }
}
