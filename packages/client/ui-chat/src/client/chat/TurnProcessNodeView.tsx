import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { IconChevronDownOutline14, TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import {
  activityAttention, activityItemFromNode, isProcessMember, liveAnswerKey,
  countShellChanges, summarizeActivity, turnFinished, type ActivityItem, type ActivitySummaryPart,
} from './activity-groups.ts'
import { ActivityKindIcon } from './ActivityKindIcon.tsx'
import { liveKindOf, liveText, shellChangesText, summaryText, verificationText } from './activity-labels.ts'
import { formatRunDuration } from './message-chrome.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import { assessVerification } from './verification.ts'
import { useActivityNodes } from './use-activity-nodes.ts'
import { useLiveDwell } from './use-dwell.ts'
import css from './TurnProcessNodeView.module.css'

const LEAVE_MS = 220
/** How long the pill says `Failed` after a tool in a running Turn fails. */
const FAILED_FLASH_MS = 2800

function isActive(item: ActivityItem): boolean {
  return item.status === 'running' || item.status === 'pending'
}

/** Parts for a Turn whose process nodes are not loaded: the spec's own durable counts. */
function fallbackParts(spec: ChatNode<'turn-process'>['data']): ActivitySummaryPart[] {
  const parts: ActivitySummaryPart[] = []
  if (spec.toolCallCount > 0) parts.push({ kind: 'tool', count: spec.toolCallCount })
  if (spec.subagentCount > 0) parts.push({ kind: 'subagent', count: spec.subagentCount })
  return parts
}

/** The text that just left, kept for one animation so the live line cross-fades. */
function useLeavingText(text: string, live: boolean): string | undefined {
  const previous = useRef(text)
  const [leaving, setLeaving] = useState<string | undefined>()
  useEffect(() => {
    if (!live || previous.current === text) {
      previous.current = text
      return
    }
    setLeaving(previous.current)
    previous.current = text
    const timer = setTimeout(() => { setLeaving(undefined) }, LEAVE_MS)
    return () => { clearTimeout(timer) }
  }, [text, live])
  return leaving
}

/**
 * Discrete activity pill above the answer: live action while the Turn runs, then
 * a one-line summary of what it did. Clicking reveals the Turn's steps and thoughts directly.
 */
export const TurnProcessNodeView = memo(function TurnProcessNodeView({
  node, turnProcess, useChat, t,
}: ChatNodeViewProps<'turn-process'>) {
  if (turnProcess === undefined) throw new Error('turn-process node requires Turn process owner state')
  const spec = node.data
  const live = turnProcess.live
  const keys = useChat(snapshot => snapshot.locations.getTurn(spec.turn))
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const nodes = useActivityNodes(nodeStore, keys)
  const items = useMemo(() => {
    const range = {
      startSeq: live ? node.location.kind === 'turn' || node.location.kind === 'step'
        ? node.location.turn.start?.seq ?? spec.controlAnchorSeq
        : spec.controlAnchorSeq : spec.processStartSeq,
      endSeq: live ? null : spec.answerAnchorSeq,
      keepKey: live ? liveAnswerKey(nodes) : undefined,
    }
    return nodes.filter(member => isProcessMember(member, range)).map(member => activityItemFromNode(member))
  }, [nodes, live, node.location, spec.controlAnchorSeq, spec.processStartSeq, spec.answerAnchorSeq])
  const attention = activityAttention(items)
  const open = turnProcess.open
  // A failure that appears while the Turn runs shows `Failed` on the pill for a moment, in the pill's own colour.
  const [failedFlash, setFailedFlash] = useState(false)
  const sawError = useRef(attention.error)
  useEffect(() => {
    const rising = attention.error && !sawError.current
    sawError.current = attention.error
    if (!rising || !live) return
    setFailedFlash(true)
    const timer = setTimeout(() => { setFailedFlash(false) }, FAILED_FLASH_MS)
    return () => { clearTimeout(timer) }
  }, [attention.error, live])

  const verification = useMemo(() => assessVerification(items), [items])
  const label = useMemo(() => {
    if (live) return failedFlash ? t('activity.state.error') : liveText(t, items.findLast(isActive))
    const parts = items.length === 0 ? fallbackParts(spec) : summarizeActivity(items)
    const turn = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn : undefined
    const runMs = turn?.start === undefined || turn.end === undefined
      ? undefined
      : Math.max(0, turn.end.time - turn.start.time)
    if (parts.length === 0 && runMs === undefined) return t('message.turnProcess.thoughtForAWhile')
    const worked = runMs === undefined
      ? t('activity.workedBare')
      : t('activity.worked', { duration: formatRunDuration(runMs, t) })
    const changed = countShellChanges(items)
    return [
      worked,
      ...parts.map(part => summaryText(t, part.kind, part.count)),
      ...changed === 0 ? [] : [shellChangesText(t, changed)],
      ...verificationText(t, verification),
    ]
      .join(t('message.turnProcess.separator'))
  }, [live, failedFlash, items, verification, spec, node.location, t])
  // The check says the turn finished; a turn that errored, was stopped or crashed did not.
  const endLocation = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn.end : undefined
  // Older projected snapshots may carry an end marker without its payload.
  const endData = (endLocation as Partial<NonNullable<typeof endLocation>> | undefined)?.data
  const finished = turnFinished(endLocation?.type === 'turn/end' ? endData?.reason.kind : undefined)
  const liveKindNow = liveKindOf(items.findLast(isActive))
  const pair = useMemo(() => ({ label, kind: liveKindNow }), [label, liveKindNow])
  const dwelled = useLiveDwell(pair, live && !failedFlash)
  const leaving = useLeavingText(dwelled.label, live)

  if (!turnProcess.foldable) return null
  const state = attention.pending ? 'pending' : attention.error ? 'error' : live ? 'running' : 'ok'
  const liveKind = dwelled.kind
  return (
    <button
      type="button"
      className={css.root}
      data-open={open || undefined}
      data-state={state}
      data-live={live || undefined}
      data-turn-process={spec.turn}
      data-turn-process-messages={spec.messageCount}
      data-turn-process-tool-calls={spec.toolCallCount}
      data-turn-process-subagents={spec.subagentCount}
      aria-expanded={open}
      onClick={(event) => {
        event.currentTarget.focus()
        pinDuringLayout(event.currentTarget)
        turnProcess.setOpen(!open)
      }}
    >
      {/* The glyph animates as loader while running, and rests with a subtle beam shimmer once settled. */}
      <TraceGlyph className={css.spark} mode={live ? 'loader' : 'beam'} size={30} />
      {live && !failedFlash && <ActivityKindIcon kind={liveKind} className={css.kind} />}
      <span className={css.labels}>
        <span key={dwelled.label} className={css.label} data-live={live || undefined}>{dwelled.label}</span>
        {leaving !== undefined && <span className={css.leaving} aria-hidden>{leaving}</span>}
      </span>
      {!live && (verification.state === 'passed' || verification.state === 'failed') && (
        <span className={css.inferredBadge} data-state={verification.state}>
          {t('activity.verification.inferred')}
        </span>
      )}
      {!live && state === 'ok' && finished && (
        <svg className={css.check} viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
      <IconChevronDownOutline14 className={css.chevron} />
    </button>
  )
})
