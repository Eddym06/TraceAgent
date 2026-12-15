import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { LIVE_ANSWER_STEP } from '../contract/store.ts'
import { isNarrationStep } from '../contract/turn-process.ts'
import {
  activityItemFromNode, isProcessMember, liveAnswerKey, summarizeActivity, turnFinished, type ActivityItem,
} from './activity-groups.ts'

/** One contiguous process segment between agent narration messages in a Turn. */
export interface TurnSegment {
  readonly id: string
  readonly turn: number
  readonly segmentIndex: number
  /** True for the first segment, which reuses the Turn's own `turn-process` pill. */
  readonly primary: boolean
  readonly firstMemberKey: string
  readonly memberKeys: readonly string[]
  readonly items: readonly ActivityItem[]
  readonly live: boolean
  /** The answer step the Turn's own disclosure is stored under, so a segment knows when the whole Turn is open. */
  readonly answerStep: number
}

/** Derived process segment lookup maps for one Chat render pass. */
export interface TurnSegmentsResult {
  readonly byMemberKey: ReadonlyMap<string, { readonly segment: TurnSegment; readonly indexInSegment: number }>
  /** Each segment's pill hangs after its last member, where the work happened; opening it reveals the steps above it. */
  readonly pillAfterKey: ReadonlyMap<string, TurnSegment>
  readonly primaryByTurn: ReadonlyMap<number, TurnSegment>
}

function turnStartSeq(node: ChatNode | undefined): number | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.start?.seq : undefined
}

/** Whether a segment holds something worth a pill: a counted action or real reasoning, not only injected context. */
function hasActivity(items: readonly ActivityItem[]): boolean {
  return summarizeActivity(items).length > 0
    || items.some(item => item.kind === 'reasoning' && item.text !== undefined)
}

/**
 * Partition foldable process members of each compact Turn into contiguous segments
 * separated by agent narration steps, so every group of steps before an agent
 * comment gets its own discrete collapsible pill.
 * @param order - Chat node keys in display order.
 * @param nodeStore - lookup for each key's node.
 * @param compactTranscript - segments exist only in the compact transcript.
 * @param running - whether the agent runs now; only then can the last segment be live.
 * @returns the segment lookup maps.
 */
export function deriveTurnSegments(
  order: readonly string[],
  nodeStore: Pick<ChatNodeStore, 'get'>,
  compactTranscript: boolean,
  running: boolean,
): TurnSegmentsResult {
  const byMemberKey = new Map<string, { readonly segment: TurnSegment; readonly indexInSegment: number }>()
  const pillAfterKey = new Map<string, TurnSegment>()
  const primaryByTurn = new Map<number, TurnSegment>()

  if (!compactTranscript) return { byMemberKey, pillAfterKey, primaryByTurn }

  // Group ordered keys per Turn first so liveAnswerKey can inspect the whole Turn.
  const keysByTurn = new Map<number, string[]>()
  for (const key of order) {
    const node = nodeStore.get(key) as ChatNode | undefined
    const location = node?.location
    const turn = location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
    if (turn === undefined) continue
    const list = keysByTurn.get(turn)
    if (list !== undefined) list.push(key)
    else keysByTurn.set(turn, [key])
  }

  for (const [turn, keys] of keysByTurn) {
    const turnNodes = keys
      .map(key => nodeStore.get(key) as ChatNode | undefined)
      .filter((node): node is ChatNode => node !== undefined)
    const control = turnNodes.find((node): node is ChatNode<'turn-process'> => node.kind === 'turn-process')
    if (control === undefined) continue

    const location = control.location
    if (location.kind !== 'turn' && location.kind !== 'step') continue
    const spec = control.data
    // A Turn whose start lies in unloaded older history still folds the steps that are loaded: leaving them
    // loose makes the pills vanish while the page loads, and they return once the rest arrives.

    const turnClosed = location.turn.status === 'closed'
    const live = !turnClosed

    const keepKey = live ? liveAnswerKey(turnNodes) : undefined
    const range = live
      ? { startSeq: turnStartSeq(control) ?? spec.controlAnchorSeq, endSeq: null, keepKey }
      : { startSeq: spec.processStartSeq, endSeq: spec.answerAnchorSeq }

    let segmentIndex = 0
    let currentMembers: ChatNode[] = []
    const builtSegments: TurnSegment[] = []

    const flush = (isLastLive: boolean): void => {
      const first = currentMembers[0]
      if (first === undefined) return
      const id = `${turn}:${segmentIndex}`
      const segment: TurnSegment = {
        id,
        turn,
        segmentIndex,
        primary: segmentIndex === 0,
        firstMemberKey: first.key,
        memberKeys: currentMembers.map(member => member.key),
        items: currentMembers.map(member => activityItemFromNode(member)),
        live: isLastLive,
        answerStep: spec.answerStep ?? LIVE_ANSWER_STEP,
      }
      builtSegments.push(segment)
      currentMembers = []
      segmentIndex += 1
    }

    for (const node of turnNodes) {
      if (node.kind === 'turn-process') continue
      if (isProcessMember(node, range)) {
        currentMembers.push(node)
        continue
      }
      if (isNarrationStep(node) && node.anchorSeq >= spec.processStartSeq) {
        flush(false)
      }
    }
    // Live only while the agent really runs: a Turn whose close event has not reached this view yet must not
    // keep showing a running action once the session is idle.
    // A question to the user leaves the agent idle until it is answered; that wait is still live.
    const waitingOnUser = currentMembers.some((member) => {
      const item = activityItemFromNode(member)
      return item.kind === 'ask' && (item.status === 'running' || item.status === 'pending')
    })
    flush(live && (running || waitingOnUser))

    // Nothing hangs below a finished Turn's closing words: work that followed them is read from the Turn's header.
    const completed = turnClosed
      && turnFinished((location.turn.end as { data?: { reason?: { kind?: string } } } | undefined)?.data?.reason?.kind)
    const closingAnchor = completed ? turnNodes.findLast(isNarrationStep)?.anchorSeq : undefined

    for (const segment of builtSegments) {
      const firstAnchor = turnNodes.find(node => node.key === segment.firstMemberKey)?.anchorSeq ?? 0
      const lastMemberKey = segment.memberKeys.at(-1)
      const afterClosing = closingAnchor !== undefined && firstAnchor > closingAnchor
      if (!afterClosing && (segment.live || hasActivity(segment.items)) && lastMemberKey !== undefined) {
        if (!primaryByTurn.has(turn)) primaryByTurn.set(turn, segment)
        pillAfterKey.set(lastMemberKey, segment)
      }
      segment.memberKeys.forEach((memberKey, indexInSegment) => {
        byMemberKey.set(memberKey, { segment, indexInSegment })
      })
    }
  }

  return { byMemberKey, pillAfterKey, primaryByTurn }
}
