/** Files a Turn changed, with net line deltas, shown under the trace waterfall. */
import { memo } from 'react'
import { MaterialFileIcon } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { summarizeChanges, type ActivityGroup } from './activity-groups.ts'
import { baseName } from './activity-labels.ts'
import css from './TurnChanges.module.css'

interface TurnChangesProps {
  readonly groups: readonly ActivityGroup[]
  readonly t: ChatViewSlotProps['t']
}

/**
 * Per-file summary of what the Turn wrote; renders nothing when no file changed.
 * @param props.groups - the Turn's activity groups in order.
 * @param props.t - owning view's locale seat.
 * @returns the summary list, or null.
 */
export const TurnChanges = memo(function TurnChanges({ groups, t }: TurnChangesProps) {
  const files = summarizeChanges(groups)
  if (files.length === 0) return null
  const added = files.reduce((sum, file) => sum + file.linesAdded, 0)
  const removed = files.reduce((sum, file) => sum + file.linesRemoved, 0)
  return (
    <div className={css.root} role="group" aria-label={t('activity.changes.title')} data-turn-changes>
      <div className={css.header}>
        <span>{t('activity.changes.title')}</span>
        <span className={css.totals}>
          {t(files.length === 1 ? 'activity.changes.files.one' : 'activity.changes.files', { count: files.length })}
          <span className={css.added}>+{added}</span>
          <span className={css.removed}>−{removed}</span>
        </span>
      </div>
      {files.map(file => (
        <div key={file.path} className={css.file} title={file.path}>
          <MaterialFileIcon name={baseName(file.path)} size={14} className={css.icon} />
          <span className={css.name}>{baseName(file.path)}</span>
          {file.created && <span className={css.badge}>{t('activity.changes.new')}</span>}
          <span className={css.added}>+{file.linesAdded}</span>
          <span className={css.removed}>−{file.linesRemoved}</span>
        </div>
      ))}
    </div>
  )
})
