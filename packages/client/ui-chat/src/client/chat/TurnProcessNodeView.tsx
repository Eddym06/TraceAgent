import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { IconChevronDownOutline14, TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import {
  activityAttention, activityItemFromNode, groupActivity, isProcessMember, liveAnswerKey,
  summarizeActivity, type ActivityItem, type ActivitySummaryPart,
} from './activity-groups.ts'
import { ActivityKindIcon } from './ActivityKindIcon.tsx'
import { liveKindOf, liveText, summaryText } from './activity-labels.ts'
import { formatRunDuration } from './message-chrome.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import { TaskIsland, useTurnTasks } from './TaskIsland.tsx'
import { TraceWaterfall } from './TraceWaterfall.tsx'
import { TurnChanges } from './TurnChanges.tsx'
import { useActivityNodes } from './use-activity-nodes.ts'
import { useDwell } from './use-dwell.ts'
import css from './TurnProcessNodeView.module.css'

const LEAVE_MS = 220
/** The shortest time one action stays on the live pill, so a quick action can still be read. */
const LIVE_MIN_MS = 800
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
 * Activity pill above the answer: the current action while the Turn runs, then
 * a one-line summary of what it did. Clicking reveals the phase-group timeline.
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
  const groups = useMemo(() => groupActivity(items), [items])
  const attention = activityAttention(items)
  const open = turnProcess.open
  // A glyph that was animating while the Turn ran finishes its mark and plays the beam; one that mounts on a
  // finished Turn rests, so history does not animate.
  const [sawLive, setSawLive] = useState(live)
  useEffect(() => { if (live) setSawLive(true) }, [live])
  const tasks = useTurnTasks(node.key)
  const ownTurn = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn : undefined
  const turnStart = ownTurn?.start?.time
  const turnEnd = ownTurn?.end?.time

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

  // A failure never opens the process by itself: a group that fails while the reader already has the
  // process open opens too; ones already present on mount (settled history) stay as they are.
  const handled = useRef<Set<string> | null>(null)
  useEffect(() => {
    const flagged = groups.filter(group => group.status === 'error' || group.status === 'pending')
    if (handled.current === null) {
      handled.current = new Set(flagged.map(group => group.id))
      return
    }
    const seen = handled.current
    const fresh = flagged.filter(group => !seen.has(group.id))
    if (fresh.length === 0) return
    for (const group of fresh) {
      seen.add(group.id)
      if (turnProcess.open) turnProcess.setGroupOpen(group.id, true)
    }
  }, [groups, turnProcess])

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
    return [worked, ...parts.map(part => summaryText(t, part.kind, part.count))]
      .join(t('message.turnProcess.separator'))
  }, [live, failedFlash, items, spec, node.location, t])
  const liveKindNow = liveKindOf(items.findLast(isActive))
  const pair = useMemo(() => ({ label, kind: liveKindNow }), [label, liveKindNow])
  const dwelled = useDwell(pair, LIVE_MIN_MS, live && !failedFlash)
  const leaving = useLeavingText(dwelled.label, live)

  if (!turnProcess.foldable) return null
  const state = attention.pending ? 'pending' : attention.error ? 'error' : live ? 'running' : 'ok'
  const liveKind = dwelled.kind
  return (
    <>
      <button
        type="button"
        className={css.root}
        data-open={open || undefined}
        data-state={state}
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
        <TraceGlyph
          className={css.spark}
          mode={live || sawLive ? 'loader' : 'static'}
          then="beam"
          beamCycles={2}
          finishing={!live}
          size={30}
        />
        {live && !failedFlash && <ActivityKindIcon kind={liveKind} className={css.kind} />}
        <span className={css.labels}>
          <span key={dwelled.label} className={css.label} data-live={live || undefined}>{dwelled.label}</span>
          {leaving !== undefined && <span className={css.leaving} aria-hidden>{leaving}</span>}
        </span>
        {!live && state === 'ok' && (
          <svg className={css.check} viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
        <IconChevronDownOutline14 className={css.chevron} />
      </button>
      <TaskIsland todos={tasks} recessed={open} startedAt={turnStart} endedAt={turnEnd} t={t} />
      {open && !live && <TraceWaterfall groups={groups} t={t} />}
      {open && !live && <TurnChanges groups={groups} t={t} />}
    </>
  )
})
