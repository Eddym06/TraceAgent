import type { CSSProperties, ReactNode } from 'react'
import css from './TaskChecklist.module.css'

/** Lifecycle of one task; mirrors the agent's todo statuses without importing them. */
export type TaskStatus = 'pending' | 'in_progress' | 'completed'

/** One row of a {@link TaskChecklist}. */
export interface TaskChecklistItem {
  /** Stable id from the agent; absent in lists written before tasks had ids. */
  readonly id?: string | undefined
  readonly content: string
  readonly status: TaskStatus
}

/** Localized text the checklist exposes to assistive technology. */
export interface TaskChecklistLabels {
  /** Accessible name of the whole list. */
  readonly list: string
  /** Accessible name of each status glyph. */
  readonly statuses: Readonly<Record<TaskStatus, string>>
}

/** Props of {@link TaskChecklist}. */
export interface TaskChecklistProps {
  readonly items: readonly TaskChecklistItem[]
  readonly labels: TaskChecklistLabels
  readonly className?: string | undefined
}

/** Props of {@link TaskProgress}. */
export interface TaskProgressProps {
  readonly done: number
  readonly total: number
  /** Tasks in progress; the bar shows them as an accent run right after the completed ones. */
  readonly active?: number | undefined
  /** Accessible name, already localized. */
  readonly label: string
  readonly className?: string | undefined
}

function CompletedGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" className={css.glyphCompleted}>
      <circle className={css.disc} cx="9" cy="9" r="7.5" />
      <path className={css.tick} d="M5.4 9.3l2.3 2.3 4.9-5.2" fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ActiveGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" className={css.glyphActive}>
      <circle className={css.track} cx="9" cy="9" r="7.4" fill="none" strokeWidth="1.5" />
      <circle className={css.arc} cx="9" cy="9" r="7.4" fill="none" strokeWidth="1.7" strokeLinecap="round" />
      <circle className={css.core} cx="9" cy="9" r="2.1" />
    </svg>
  )
}

function PendingGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" className={css.glyphPending}>
      <circle cx="9" cy="9" r="7.4" fill="none" strokeWidth="1.4" strokeDasharray="2.6 2.6" />
    </svg>
  )
}

function StatusGlyph({ status }: { readonly status: TaskStatus }): ReactNode {
  if (status === 'completed') return <CompletedGlyph />
  if (status === 'in_progress') return <ActiveGlyph />
  return <PendingGlyph />
}

/**
 * The agent's task list: one row per task with a status glyph that animates when the status changes
 * (the glyph is keyed by status, so a completed task draws its check once). Text styling follows the
 * status through `data-status`; motion stops under `prefers-reduced-motion`.
 */
export function TaskChecklist({ items, labels, className }: TaskChecklistProps): ReactNode {
  return (
    <ul className={className === undefined ? css.list : `${css.list} ${className}`} aria-label={labels.list}>
      {items.map((item, index) => (
        <li key={item.id ?? `${String(index)}:${item.content}`} className={css.item} data-status={item.status}>
          <span key={item.status} className={css.glyph} role="img" aria-label={labels.statuses[item.status]}>
            <StatusGlyph status={item.status} />
          </span>
          <span className={css.content}>{item.content}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * A progress bar for a task list, cut into one segment per task: the solid fill grows to `done / total`
 * and, when `active` tasks are running, an accent fill extends over the segments they occupy.
 */
export function TaskProgress({ done, total, active = 0, label, className }: TaskProgressProps): ReactNode {
  const ratio = total === 0 ? 0 : Math.min(1, done / total)
  const activeRatio = total === 0 ? 0 : Math.min(1 - ratio, active / total)
  const style = {
    '--task-progress': String(ratio),
    '--task-active': String(activeRatio),
    '--task-total': String(Math.max(1, total)),
  } as CSSProperties
  return (
    <span
      className={className === undefined ? css.progress : `${css.progress} ${className}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      style={style}
    >
      <span className={css.fill} />
      {activeRatio > 0 && <span className={css.fillActive} />}
    </span>
  )
}
