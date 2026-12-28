import { memo, useCallback, useMemo } from 'react'
import { JsonBlock } from '@eddym06/traceagent-client-ui-primitives'
import type { ConversationLocationDataStore, ConversationTurnDataMap } from '@eddym06/traceagent-client-ui-conversation/client'
import type { ChatNodeOwnerProps, ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import { LIVE_ANSWER_STEP } from '../contract/store.ts'
import { storedTurnProcessEntry } from '../stores.ts'
import { isProcessMember, liveAnswerKey, type ProcessRange } from './activity-groups.ts'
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
  readonly segmentId?: string | undefined
  readonly segmentPrimary?: boolean | undefined
  readonly segmentIndexInSegment?: number | undefined
  readonly segmentOpen?: boolean | undefined
  /** Open or close one segment by id; used when find-in-page reveals a folded step. */
  readonly onOpenSegment?: ((segmentId: string, open: boolean) => void) | undefined
  /** A user or steering row with a later user or steering row after it; its actions show on hover only. */
  readonly earlierPrompt?: boolean | undefined
  readonly useStore: ChatViewSlotProps['useStore']
  readonly actions: ChatViewSlotProps['actions']
  readonly renderSlot: ChatViewSlotProps['renderSlot']
  readonly t: ChatViewSlotProps['t']
}

type RoutedChatNodeOwner = {
  [Kind in ChatNode['kind']]: ChatNodeOwnerProps & { readonly node: ChatNode<Kind> }
}[ChatNode['kind']]

const EMPTY_KEYS: readonly string[] = []

function turnStartSeq(node: ChatNode | undefined): number | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.start?.seq : undefined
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
  segmentId, segmentIndexInSegment, segmentOpen, onOpenSegment, earlierPrompt,
  cwd, sessionId, openFile, runTerminalCommand, openSkill, inspectCall, forkAt, resubmit, undoTurns, emptyUndoTurns,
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
  // The window is the log's tail, so a Turn whose start is not loaded still has its latest steps. They fold
  // like any other: leaving them loose made the pills vanish while older history loaded.
  const processWindowReady = processSpec !== undefined
    && processPresentation !== undefined
    && compactTranscript
    && processPresentation.turnClosed
  // While the Turn runs, its steps fold under the discrete pill just like settled Turns.
  const live = processSpec !== undefined
    && processPresentation !== undefined
    && compactTranscript
    && !processPresentation.turnClosed
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const turnKeys = useChat(snapshot => processSpec !== undefined && live
    ? snapshot.locations.getTurn(processSpec.turn)
    : EMPTY_KEYS)
  // The latest step of a running Turn may still become its answer, so it stays in the flow.
  const keepKey = useMemo(
    () => live ? liveAnswerKey(turnKeys.flatMap(key => nodeStore.get(key) ?? [])) : undefined,
    [live, turnKeys, nodeStore, node],
  )
  const range: ProcessRange | undefined = processSpec === undefined
    ? undefined
    : live
      ? { startSeq: turnStartSeq(routedNode) ?? processSpec.controlAnchorSeq, endSeq: null, keepKey }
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
  const turnProcess = useMemo(() => processSpec === undefined
    ? undefined
    : {
      spec: processSpec,
      foldable,
      live,
      open: processOpen,
      setOpen,
    }, [
    foldable, live, processOpen, processSpec, setOpen,
  ])
  // The Turn's header sits at its top and unfolds every step downward. It appears once the Turn has ended:
  // while it runs, the activity pill is the status, and a second mark would compete with it.
  const controllerInactive = routedNode?.kind === 'turn-process'
    && (!foldable || live)
  // The running Turn's candidate answer sits as close to the pill as the settled answer will.
  const liveAnswer = live
    && routedNode?.kind === 'assistant-step'
    && routedNode.key === keepKey
    && !processOpen
  const compactAnswer = liveAnswer || (processAnswer
    && foldable
    && processPresentation.compactAnswer
    && !processOpen)
  const independentContext = routedNode?.kind === 'context' && routedNode.processIndependent === true
  const earlyContext = compactTranscript
    && !historyIncomplete
    && processSpec === undefined
    && !independentContext
    && routedNode?.kind === 'context'
    && (routedNode.location.kind === 'turn' || routedNode.location.kind === 'step')
    && routedNode.location.turn.status !== 'closed'
  const memberOpen = processOpen || segmentOpen === true
  const processHidden = controllerInactive || earlyContext || (routedNode?.kind === 'context' && !independentContext)
    || (foldable && processMember && !memberOpen)
  const revealProcess = useCallback(() => {
    if (!processMember) return
    setOpen(true)
    // The segment pill must report the same state as the rows the search just revealed.
    if (segmentId !== undefined) onOpenSegment?.(segmentId, true)
  }, [processMember, setOpen, segmentId, onOpenSegment])
  const wrapperRef = useSearchableHidden(processHidden, revealProcess)
  useRevealAnimation(wrapperRef, processHidden, segmentIndexInSegment ?? 0)
  const owner = useMemo<ChatNodeOwnerProps | null>(() => node === undefined
    ? null
    : {
      sessionId,
      cwd,
      openFile,
      runTerminalCommand,
      openSkill,
      inspectCall,
      forkAt,
      resubmit,
      undoTurns,
      emptyUndoTurns,
      loadImage,
      renderMessageImages,
      fileMentions,
      turnProcess,
    }, [
    node, sessionId, cwd, openFile, runTerminalCommand, openSkill, inspectCall, forkAt, resubmit, undoTurns, emptyUndoTurns,
    loadImage, renderMessageImages, fileMentions, turnProcess,
  ])
  if (routedNode === undefined || owner === null) return null
  const turnData = turnDataOf(routedNode)
  // Runtime dispatch owns the correlation: every Node's discriminant is the
  // keyed-slot entry passed alongside that same Node. TypeScript does not
  // distribute an object containing a union into a union of objects itself.
  const routedOwner = { ...owner, node: routedNode } as RoutedChatNodeOwner
  return (
    <div
      ref={wrapperRef}
      className={css.flowItem}
      data-chat-anchor-key={routedNode.key}
      data-chat-flow-key={routedNode.key}
      data-chat-flow-kind={routedNode.kind}
      data-chat-flow-earlier-prompt={earlierPrompt || undefined}
      data-chat-turn={turn}
      data-turn-process-member={processMember || undefined}
      data-turn-process-hidden={processHidden || undefined}
      data-turn-process-answer={compactAnswer || undefined}
      data-segment-open={(processMember && memberOpen) || undefined}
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
  )
})
