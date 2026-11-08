/** One phase-group row of the activity timeline; opening it reveals the group's detail cards. */
import { memo, useMemo, type ReactNode } from 'react'
import { IconChevronDownOutline14, MaterialFileIcon } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { activityItemFromNode, groupActivity, type ActivityGroup } from './activity-groups.ts'
import { baseName, groupTitle, stateText, summaryText } from './activity-labels.ts'
import { formatLatencySeconds } from './message-chrome.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import { useActivityNodes } from './use-activity-nodes.ts'
import css from './ActivityGroupHeader.module.css'

const MAX_CHIPS = 3
/** Rows older than this many steps share the faintest fade. */
const MAX_FADE_STEP = 5
/** Duration at which the magnitude bar is full; longer steps clamp. */
const BAR_FULL_MS = 60_000

/**
 * Fill ratio of the magnitude bar: logarithmic so a 200 ms read and a 40 s test run both stay visible.
 * @param ms - step wall time.
 * @returns ratio in [0.04, 1].
 */
export function durationRatio(ms: number): number {
  return Math.min(1, Math.max(0.04, Math.log10(1 + ms) / Math.log10(1 + BAR_FULL_MS)))
}

interface ActivityGroupHeaderProps {
  readonly keys: readonly string[]
  readonly nodeStore: ChatNodeStore
  readonly open: boolean
  /** The Turn is running: reasoning groups stay out of the list and older rows fade. */
  readonly live?: boolean
  /** Groups opened after this one; drives the fade of a running Turn's older rows. */
  readonly recency?: number
  readonly onToggle: () => void
  readonly t: ChatViewSlotProps['t']
}

function FileChips({ group, t }: { group: ActivityGroup; t: ChatViewSlotProps['t'] }) {
  const paths = [...new Set(group.items.flatMap(item => item.target === undefined ? [] : [item.target]))]
  if (paths.length === 0) return null
  return (
    <span className={css.chips}>
      {paths.slice(0, MAX_CHIPS).map(path => (
        <span key={path} className={css.chip} title={path}>
          <MaterialFileIcon name={baseName(path)} size={12} className={css.chipIcon} />
          <span className={css.chipName}>{baseName(path)}</span>
        </span>
      ))}
      {paths.length > MAX_CHIPS && (
        <span className={css.more}>{t('activity.more', { count: paths.length - MAX_CHIPS })}</span>
      )}
    </span>
  )
}

function Result({ group }: { group: ActivityGroup }): ReactNode {
  if (group.status === 'running' || group.status === 'pending') return null
  if (group.status === 'error') return <span className={css.fail} aria-hidden>✗</span>
  if (group.linesAdded > 0 || group.linesRemoved > 0) {
    return (
      <span className={css.delta} aria-hidden>
        <span className={css.added}>+{group.linesAdded}</span>
        <span className={css.removed}>−{group.linesRemoved}</span>
      </span>
    )
  }
  return group.kind === 'command' || group.kind === 'subagent'
    ? <span className={css.ok} aria-hidden>✓</span>
    : null
}

function Duration({ group, t }: { group: ActivityGroup; t: ChatViewSlotProps['t'] }): ReactNode {
  if (group.durationMs === undefined) return null
  return (
    <span className={css.duration} data-activity-duration={group.durationMs}>
      <span className={css.durationBar} aria-hidden>
        <span className={css.durationFill} style={{ width: `${(durationRatio(group.durationMs) * 100).toFixed(1)}%` }} />
      </span>
      <span className={css.durationText}>{t('duration.seconds', { seconds: formatLatencySeconds(group.durationMs) })}</span>
    </span>
  )
}

function Detail({ group, t }: { group: ActivityGroup; t: ChatViewSlotProps['t'] }): ReactNode {
  const first = group.items.find(item => item.kind === group.kind) ?? group.items[0]
  if (first === undefined) return null
  if (group.kind === 'reasoning') {
    return group.count === 1 && first.text !== undefined
      ? <span className={css.thought}>{first.text}</span>
      : <span className={css.summary}>{summaryText(t, group.kind, group.count)}</span>
  }
  const summary = <span className={css.summary}>{summaryText(t, group.kind, group.count)}</span>
  if (group.kind === 'read' || group.kind === 'edit' || group.kind === 'create') {
    return <>{summary}<FileChips group={group} t={t} /></>
  }
  if (group.count === 1 && first.target !== undefined) {
    return <span className={group.kind === 'command' ? css.command : css.summary}>{first.target}</span>
  }
  return summary
}

/** Collapsible group row: phase title, merged summary, file chips and inline result. */
export const ActivityGroupHeader = memo(function ActivityGroupHeader({
  keys, nodeStore, open, live = false, recency = 0, onToggle, t,
}: ActivityGroupHeaderProps) {
  const nodes = useActivityNodes(nodeStore, keys)
  const group = useMemo(
    () => groupActivity(nodes.map(node => activityItemFromNode(node)))[0],
    [nodes],
  )
  if (group === undefined) return null
  // The pill narrates thinking while the Turn runs, so reasoning gets no row of its own.
  if (live && group.kind === 'reasoning') return null
  return (
    <div
      className={css.root}
      data-phase={group.phase}
      data-status={group.status}
      data-open={open || undefined}
      data-live={live || undefined}
      data-recency={live ? Math.min(recency, MAX_FADE_STEP) : undefined}
    >
      <span className={css.dot} aria-hidden />
      <button
        type="button"
        className={css.row}
        aria-expanded={open}
        data-activity-group={group.id}
        onClick={(event) => {
          pinDuringLayout(event.currentTarget)
          onToggle()
        }}
      >
        <span className={css.title}>{groupTitle(t, group)}</span>
        <span className={css.detail}><Detail group={group} t={t} /></span>
        <Duration group={group} t={t} />
        <span className={css.state}>{stateText(t, group.status)}</span>
        <Result group={group} />
        <IconChevronDownOutline14 className={css.chevron} />
      </button>
    </div>
  )
})
