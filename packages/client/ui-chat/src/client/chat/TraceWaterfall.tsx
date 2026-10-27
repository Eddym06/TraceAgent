/** Turn trace waterfall: one bar per timed activity group on a shared time axis. */
import { memo } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ActivityGroup } from './activity-groups.ts'
import { buildWaterfall } from './activity-groups.ts'
import { groupTitle } from './activity-labels.ts'
import { formatLatencySeconds } from './message-chrome.ts'
import css from './TraceWaterfall.module.css'

interface TraceWaterfallProps {
  readonly groups: readonly ActivityGroup[]
  readonly t: ChatViewSlotProps['t']
}

/**
 * Move focus to a group's timeline row and bring it into view.
 * @param id - group id carried by the row's `data-activity-group` attribute.
 */
function revealGroup(id: string): void {
  const row = [...document.querySelectorAll<HTMLElement>('[data-activity-group]')]
    .find(candidate => candidate.dataset.activityGroup === id)
  row?.focus()
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

/**
 * Waterfall of a Turn's timed steps; renders nothing when fewer than two steps carry durations.
 * @param props.groups - the Turn's activity groups in order.
 * @param props.t - owning view's locale seat.
 * @returns the waterfall, or null.
 */
export const TraceWaterfall = memo(function TraceWaterfall({ groups, t }: TraceWaterfallProps) {
  const { spanMs, rows } = buildWaterfall(groups)
  if (rows.length === 0) return null
  return (
    <div className={css.root} role="group" aria-label={t('activity.trace.label')} data-trace-waterfall>
      <div className={css.axis}>
        <span>{t('activity.trace.label')}</span>
        <span className={css.span}>{t('activity.trace.span', { seconds: formatLatencySeconds(spanMs) })}</span>
      </div>
      {rows.map(({ id, group, offset, width }) => (
        <button
          key={id}
          type="button"
          className={css.row}
          data-phase={group.phase}
          data-status={group.status}
          onClick={() => { revealGroup(id) }}
        >
          <span className={css.name}>{groupTitle(t, group)}</span>
          <span className={css.lane}>
            <span className={css.bar} style={{ left: `${offset.toFixed(2)}%`, width: `${width.toFixed(2)}%` }} />
          </span>
          <span className={css.time}>{t('duration.seconds', { seconds: formatLatencySeconds(group.durationMs ?? 0) })}</span>
        </button>
      ))}
    </div>
  )
})
