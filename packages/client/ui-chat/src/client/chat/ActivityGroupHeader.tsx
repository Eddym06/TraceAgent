/** One phase-group row of the activity timeline; opening it reveals the group's detail cards. */
import { memo, useMemo, type ReactNode } from 'react'
import { IconChevronDownOutline14, MaterialFileIcon } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'
import { activityItemFromNode, groupActivity, type ActivityGroup } from './activity-groups.ts'
import { baseName, groupTitle, stateText, summaryText } from './activity-labels.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import { useActivityNodes } from './use-activity-nodes.ts'
import css from './ActivityGroupHeader.module.css'

const MAX_CHIPS = 3

interface ActivityGroupHeaderProps {
  readonly keys: readonly string[]
  readonly nodeStore: ChatNodeStore
  readonly open: boolean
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
  keys, nodeStore, open, onToggle, t,
}: ActivityGroupHeaderProps) {
  const nodes = useActivityNodes(nodeStore, keys)
  const group = useMemo(
    () => groupActivity(nodes.map(node => activityItemFromNode(node)))[0],
    [nodes],
  )
  if (group === undefined) return null
  return (
    <div className={css.root} data-phase={group.phase} data-status={group.status} data-open={open || undefined}>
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
        <span className={css.state}>{stateText(t, group.status)}</span>
        <Result group={group} />
        <IconChevronDownOutline14 className={css.chevron} />
      </button>
    </div>
  )
})
