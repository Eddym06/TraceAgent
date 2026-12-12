import { memo, useMemo } from 'react'
import { IconChevronDownOutline14, TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { activityAttention, countShellChanges, summarizeActivity, type ActivityItem } from './activity-groups.ts'
import { ActivityKindIcon } from './ActivityKindIcon.tsx'
import { liveKindOf, liveText, shellChangesText, summaryText } from './activity-labels.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import type { TurnSegment } from './turn-segments.ts'
import { useLiveDwell } from './use-dwell.ts'
import css from './TurnProcessNodeView.module.css'

function isActive(item: ActivityItem): boolean {
  return item.status === 'running' || item.status === 'pending'
}

interface TurnSegmentPillProps {
  readonly segment: TurnSegment
  readonly open: boolean
  readonly onToggle: (segmentId: string, open: boolean) => void
  readonly t: ChatViewSlotProps['t']
}

/**
 * Discrete collapsible pill for a secondary process segment inside a multi-comment Turn,
 * collapsed by default, its chevron pointing right; opening it shows every step of the segment above it and turns the chevron up.
 */
export const TurnSegmentPill = memo(function TurnSegmentPill({
  segment, open, onToggle, t,
}: TurnSegmentPillProps) {
  const attention = useMemo(() => activityAttention(segment.items), [segment.items])
  const label = useMemo(() => {
    if (segment.live) return liveText(t, segment.items.findLast(isActive))
    const parts = summarizeActivity(segment.items)
    if (parts.length === 0) return t('message.turnProcess.thoughtForAWhile')
    const changed = countShellChanges(segment.items)
    return [
      ...parts.map(part => summaryText(t, part.kind, part.count)),
      ...changed === 0 ? [] : [shellChangesText(t, changed)],
    ].join(t('message.turnProcess.separator'))
  }, [segment.live, segment.items, t])
  const liveKindNow = liveKindOf(segment.items.findLast(isActive))
  const pair = useMemo(() => ({ label, kind: liveKindNow }), [label, liveKindNow])
  const dwelled = useLiveDwell(pair, segment.live)

  const state = attention.pending ? 'pending' : attention.error ? 'error' : segment.live ? 'running' : 'ok'
  return (
    <button
      type="button"
      className={css.root}
      data-open={open || undefined}
      data-state={state}
      data-live={segment.live || undefined}
      data-turn-segment={segment.id}
      data-up=""
      aria-expanded={open}
      onClick={(event) => {
        event.currentTarget.focus()
        pinDuringLayout(event.currentTarget)
        onToggle(segment.id, !open)
      }}
    >
      {segment.live && <TraceGlyph className={css.spark} mode="loader" size={30} />}
      {segment.live && <ActivityKindIcon kind={dwelled.kind} className={css.kind} />}
      <span className={css.labels}>
        <span key={dwelled.label} className={css.label} data-live={segment.live || undefined}>{dwelled.label}</span>
      </span>
      {!segment.live && state === 'ok' && (
        <svg className={css.check} viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
      <IconChevronDownOutline14 className={css.chevron} />
    </button>
  )
})
