import { memo, useCallback, useMemo } from 'react'
import { JsonBlock } from '@eddym06/traceagent-client-ui-primitives'
import type { ConversationLocationDataStore, ConversationTurnDataMap } from '@eddym06/traceagent-client-ui-conversation/client'
import type { ChatNodeOwnerProps, ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { LIVE_ANSWER_STEP } from '../contract/store.ts'
import { storedTurnProcessEntry } from '../stores.ts'
import { ActivityGroupHeader } from './ActivityGroupHeader.tsx'
import {
  activityItemFromNode, groupActivity, groupMembership, isProcessMember, type GroupSeat,
} from './activity-groups.ts'
import { useRevealAnimation } from './use-reveal-animation.ts'
import { useSearchableHidden } from './searchable-hidden.ts'
import css from './ChatView.module.css'

interface ChatNodeSeatProps extends ChatNodeOwnerProps {
  readonly nodeKey: string
  readonly useChatNode: ChatViewSlotProps['useChatNode']
  readonly useChatNodeProcess: ChatViewSlotProps['useChatNodeProcess']
  readonly useChat: ChatViewSlotProps['useChat']
  readonly historyIncomplete: boolean
  readonly compactTranscript: boolean
  readonly useStore: ChatViewSlotProps['useStore']
  readonly actions: ChatViewSlotProps['actions']
  readonly renderSlot: ChatViewSlotProps['renderSlot']
  readonly t: ChatViewSlotProps['t']
}

type RoutedChatNodeOwner = {
  [Kind in ChatNode['kind']]: ChatNodeOwnerProps & { readonly node: ChatNode<Kind> }
}[ChatNode['kind']]

const EMPTY_KEYS: readonly string[] = []
const membershipCache = new WeakMap<readonly string[], Map<string, Map<string, GroupSeat>>>()

/** Group seats of one Turn's process members; shared by every Seat of the Turn. */
function membershipOf(
  keys: readonly string[],
  nodeStore: ChatNodeStore,
  range: { readonly startSeq: number; readonly endSeq: number | null },
): Map<string, GroupSeat> {
  const rangeKey = `${range.startSeq}:${range.endSeq}`
  const byRange = membershipCache.get(keys) ?? new Map<string, Map<string, GroupSeat>>()
  membershipCache.set(keys, byRange)
  const cached = byRange.get(rangeKey)
  if (cached !== undefined) return cached
  const members = keys.flatMap((key) => {
    const member = nodeStore.get(key)
    return member !== undefined && isProcessMember(member, range) ? [activityItemFromNode(member)] : []
  })
  const membership = groupMembership(groupActivity(members))
  byRange.set(rangeKey, membership)
  return membership
}

function turnDataOf(node: ChatNode | undefined): ConversationLocationDataStore<ConversationTurnDataMap> | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.data : undefined
}

function turnOf(node: ChatNode | undefined): number | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
}

/** Subscribe, apply Turn-process visibility, and dispatch one stable Context key. */
export const ChatNodeSeat = memo(function ChatNodeSeat({
  nodeKey, useChatNode, useChatNodeProcess, useChat, historyIncomplete, compactTranscript,
  cwd, openFile, openSkill, inspectCall, forkAt, resubmit,
  loadImage, renderMessageImages, fileMentions, useStore, actions, renderSlot, t,
}: ChatNodeSeatProps) {
  const node = useChatNode(nodeKey)
  const routedNode = node as ChatNode | undefined
  const turn = turnOf(routedNode)
  const processPresentation = useChatNodeProcess(nodeKey)
  const processSpec = processPresentation?.spec
  const storedEntry = useStore(state => processSpec === undefined
    ? undefined
    : storedTurnProcessEntry(state, processSpec.turn))
  // A running Turn has no answer step yet; its disclosure is stored under a sentinel.
  const answerStep = processSpec === undefined ? null : processSpec.answerStep ?? LIVE_ANSWER_STEP
  const processEntry = answerStep !== null && storedEntry?.answerStep === answerStep
    ? storedEntry
    : undefined
  const processOpen = processEntry !== undefined
  const setOpen = useCallback((open: boolean) => {
    if (processSpec !== undefined) {
      actions.setTurnProcessOpen(processSpec.turn, processSpec.answerStep ?? LIVE_ANSWER_STEP, open)
    }
  }, [actions, processSpec])
  const setGroupOpen = useCallback((groupId: string, open: boolean) => {
    actions.setActivityGroupOpen(groupId, open)
  }, [actions])
  const processWindowReady = processSpec !== undefined
    && processPresentation !== undefined
    && compactTranscript
    && processSpec.answerAnchorSeq !== null
    && processPresentation.turnClosed
    && !historyIncomplete
  // While the Turn runs, only its Tool calls fold, so the pill can narrate the current action.
  const live = processSpec !== undefined
    && processPresentation !== undefined
    && compactTranscript
    && !historyIncomplete
    && !processPresentation.turnClosed
  const range = processSpec === undefined
    ? undefined
    : live
      ? { startSeq: processSpec.controlAnchorSeq, endSeq: null }
      : { startSeq: processSpec.processStartSeq, endSeq: processSpec.answerAnchorSeq }
  const processMember = routedNode !== undefined
    && range !== undefined
    && (processWindowReady || live)
    && isProcessMember(routedNode, range)
  const processAnswer = routedNode !== undefined
    && processWindowReady
    && routedNode.kind === 'assistant-step'
    && routedNode.data.step === processSpec.answerStep
  const ownsDisclosure = routedNode?.kind === 'turn-process' || processAnswer
  const foldable = (processWindowReady
    && (processMember || (ownsDisclosure
      && (processPresentation.hasExternalProcess || processSpec.inlineReasoning))))
    || (live && (processMember || routedNode?.kind === 'turn-process'))
  const turnKeys = useChat(snapshot => processMember
    ? snapshot.locations.getTurn(processSpec.turn)
    : EMPTY_KEYS)
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const groupSeat = useMemo(
    () => processMember && turnKeys.length > 0
      ? membershipOf(turnKeys, nodeStore, range).get(nodeKey)
      : undefined,
    [processMember, range?.startSeq, range?.endSeq, turnKeys, nodeStore, nodeKey],
  )
  const groupOpen = useStore(state => groupSeat !== undefined
    && state.openActivityGroups.includes(groupSeat.groupId))
  const turnProcess = useMemo(() => processSpec === undefined
    ? undefined
    : {
      spec: processSpec,
      foldable,
      live,
      open: processOpen,
      setOpen,
      setGroupOpen,
    }, [
    foldable, live, processOpen, processSpec, setOpen, setGroupOpen,
  ])
  const controllerInactive = routedNode?.kind === 'turn-process'
    && !foldable
  const compactAnswer = processAnswer
    && foldable
    && processPresentation.compactAnswer
    && !processOpen
  // A member shows only when its Turn is open and its own group row is expanded.
  const processHidden = controllerInactive || (foldable && processMember && !(processOpen && groupOpen))
  const showGroupHeader = foldable && processMember && processOpen && groupSeat?.first === true
  const revealProcess = useCallback(() => {
    if (!processMember) return
    setOpen(true)
    if (groupSeat !== undefined) setGroupOpen(groupSeat.groupId, true)
  }, [processMember, setOpen, setGroupOpen, groupSeat])
  const wrapperRef = useSearchableHidden(processHidden, revealProcess)
  useRevealAnimation(wrapperRef, processHidden)
  const owner = useMemo<ChatNodeOwnerProps | null>(() => node === undefined
    ? null
    : {
      cwd,
      openFile,
      openSkill,
      inspectCall,
      forkAt,
      resubmit,
      loadImage,
      renderMessageImages,
      fileMentions,
      turnProcess,
    }, [
    node, cwd, openFile, openSkill, inspectCall, forkAt, resubmit,
    loadImage, renderMessageImages, fileMentions, turnProcess,
  ])
  if (routedNode === undefined || owner === null) return null
  const turnData = turnDataOf(routedNode)
  // Runtime dispatch owns the correlation: every Node's discriminant is the
  // keyed-slot entry passed alongside that same Node. TypeScript does not
  // distribute an object containing a union into a union of objects itself.
  const routedOwner = { ...owner, node: routedNode } as RoutedChatNodeOwner
  return (
    <>
      {showGroupHeader && (
        <ActivityGroupHeader
          keys={groupSeat.keys}
          nodeStore={nodeStore}
          open={groupOpen}
          onToggle={() => { setGroupOpen(groupSeat.groupId, !groupOpen) }}
          t={t}
        />
      )}
      <div
        ref={wrapperRef}
        className={css.flowItem}
        data-chat-anchor-key={routedNode.key}
        data-chat-flow-key={routedNode.key}
        data-chat-flow-kind={routedNode.kind}
        data-chat-turn={turn}
        data-turn-process-member={processMember || undefined}
        data-turn-process-hidden={processHidden || undefined}
        data-turn-process-answer={compactAnswer || undefined}
      >
        {renderSlot('conversation.chat.node', routedOwner, {
          entryKey: routedNode.kind,
          hookContext: turnData,
          fallback: (
            <JsonBlock
              label={t('message.unknownSurface', { type: routedNode.kind })}
              payload={routedNode.data}
              truncatedLabel={total => t('json.truncated', { total })}
            />
          ),
        })}
      </div>
    </>
  )
})
