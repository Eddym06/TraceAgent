/** Turn trace ribbon: one segment per timed activity group on a shared time axis. */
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

/** Segments whose centre sits within this share of an end anchor their tooltip to that end. */
const EDGE_PERCENT = 22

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
 * Where a segment's tooltip sits so it never spills past the ribbon.
 * @param offset - segment start as a percentage of the span.
 * @param width - segment width as a percentage of the span.
 * @returns `start` or `end` near an end of the ribbon, otherwise `middle`.
 */
function tipEdge(offset: number, width: number): 'start' | 'middle' | 'end' {
  const centre = offset + width / 2
  if (centre < EDGE_PERCENT) return 'start'
  if (centre > 100 - EDGE_PERCENT) return 'end'
  return 'middle'
}

/**
 * Ribbon of a Turn's timed steps: each segment is placed and sized by wall time, the empty track
 * between segments is time spent waiting, and each segment opens its timeline row. Renders nothing
 * when fewer than two steps carry durations.
 * @param props.groups - the Turn's activity groups in order.
 * @param props.t - owning view's locale seat.
 * @returns the ribbon, or null.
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
      <div className={css.ribbon}>
        {rows.map(({ id, group, offset, width }) => {
          const title = groupTitle(t, group)
          const time = t('duration.seconds', { seconds: formatLatencySeconds(group.durationMs ?? 0) })
          return (
            <button
              key={id}
              type="button"
              className={css.segment}
              data-phase={group.phase}
              data-status={group.status}
              data-tip={tipEdge(offset, width)}
              aria-label={`${title} ${time}`}
              style={{ left: `${offset.toFixed(2)}%`, width: `${width.toFixed(2)}%` }}
              onClick={() => { revealGroup(id) }}
            >
              <span className={css.tip} aria-hidden>{title} · {time}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
})
