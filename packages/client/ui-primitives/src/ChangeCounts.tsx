/**
 * The compact `+N −M` pair every surface shows beside a changed file.
 *
 * One place owns the rules: a side appears only when its count was measured, a
 * measured zero stays visible, both sides keep their order and one separating
 * space, and the pair carries an accessible name spelled in the caller's own
 * copy — `"12 added, 3 removed"`, `"12 added"`, or `"3 removed"` — so a screen
 * reader hears words instead of the bare signs. Callers localize the two
 * sentences they pass; this module owns how the pair is composed.
 */
import type { ReactNode } from 'react'
import css from './ChangeCounts.module.css'

/** Props of {@link ChangeCounts}. */
export interface ChangeCountsProps {
  /** Lines added, or absent when the change was never measured. */
  readonly added?: number | undefined
  /** Lines removed, or absent when the change was never measured. */
  readonly removed?: number | undefined
  /** Localized sentence for one added count, for example `(12) => '12 added'`. */
  readonly describeAdded: (count: number) => string
  /** Localized sentence for one removed count, for example `(3) => '3 removed'`. */
  readonly describeRemoved: (count: number) => string
  /** Caller-owned class placed on the pair. */
  readonly className?: string | undefined
}

/**
 * Render the measured line counts of one change, or nothing when neither side
 * was measured.
 * @param props - both counts, the two localized sentences, and an optional class.
 * @returns the named pair, or `null` when there is nothing measured to show.
 */
export function ChangeCounts({
  added, removed, describeAdded, describeRemoved, className,
}: ChangeCountsProps): ReactNode {
  if (added === undefined && removed === undefined) return null
  const label = [
    added === undefined ? undefined : describeAdded(added),
    removed === undefined ? undefined : describeRemoved(removed),
  ].filter(part => part !== undefined).join(', ')
  return (
    <span className={className === undefined ? css.counts : `${css.counts} ${className}`} role="img" data-change-counts="" aria-label={label}>
      {added === undefined ? null : <span className={css.added}>+{added}</span>}
      {added !== undefined && removed !== undefined ? ' ' : null}
      {removed === undefined ? null : <span className={css.removed}>−{removed}</span>}
    </span>
  )
}
