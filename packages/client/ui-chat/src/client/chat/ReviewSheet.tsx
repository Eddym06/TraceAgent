/**
 * The phone's review sheet: one card per pending edited file, swiped right to keep it and left to undo it, tapped
 * to open a compact coloured diff. Decisions go through the same keep and undo verbs as the desktop dock.
 */
import { useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { BottomSheet, MaterialFileIcon } from '@eddym06/traceagent-client-ui-primitives'
import { baseName } from './activity-labels.ts'
import { reviewRows, swipeVerdict } from './mobile-review.ts'
import type { EditedFile } from './review-edits.ts'
import type { EditedFilesDockProps } from './EditedFilesDock.tsx'
import css from './ReviewSheet.module.css'

type Translate = EditedFilesDockProps['t']

/** Rows drawn per side of a hunk before the rest folds into a count. */
const DIFF_ROW_LIMIT = 12
/** Travel in px before a drag counts as a swipe rather than a tap. */
const TAP_SLOP = 6

interface SwipeCardProps {
  readonly file: EditedFile
  readonly busy: boolean
  readonly error: string | undefined
  readonly onVerdict: (verdict: 'keep' | 'undo') => void
  readonly t: Translate
}

/** One file card: the swipe surface over keep/undo hints, with a collapsible diff. */
function SwipeCard({ file, busy, error, onVerdict, t }: SwipeCardProps) {
  const [dx, setDx] = useState(0)
  const [open, setOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; id: number } | undefined>(undefined)
  const moved = useRef(false)
  const surface = useRef<HTMLDivElement | null>(null)
  const rows = reviewRows(file.hunks ?? [], DIFF_ROW_LIMIT)

  const onDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (busy || (event.target as HTMLElement).closest('[data-review-diff], [data-review-actions]') !== null) return
    drag.current = { x: event.clientX, id: event.pointerId }
    moved.current = false
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (current === undefined || current.id !== event.pointerId) return
    const travel = event.clientX - current.x
    if (Math.abs(travel) > TAP_SLOP) moved.current = true
    setDx(travel)
  }
  const finish = (event: PointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const current = drag.current
    if (current === undefined || current.id !== event.pointerId) return
    const travel = event.clientX - current.x
    drag.current = undefined
    setDragging(false)
    const verdict = cancelled ? undefined : swipeVerdict(travel, surface.current?.offsetWidth ?? 0)
    setDx(0)
    if (verdict !== undefined) onVerdict(verdict)
  }

  const direction = dx > 0 ? 'keep' : dx < 0 ? 'undo' : undefined
  return (
    <li className={css.item} data-direction={direction} data-busy={busy || undefined} data-review-card={file.path}>
      <div className={css.under} aria-hidden="true">
        <span className={css.keepHint}>✓ {t('review.swipeKeep')}</span>
        <span className={css.undoHint}>{t('review.swipeUndo')} ↶</span>
      </div>
      <div
        ref={surface}
        className={css.card}
        style={{ transform: dx === 0 ? undefined : `translateX(${dx}px)`, transition: dragging ? 'none' : undefined }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(event) => { finish(event, false) }}
        onPointerCancel={(event) => { finish(event, true) }}
      >
        <button
          type="button"
          className={css.head}
          aria-expanded={open}
          onClick={() => { if (!moved.current) setOpen(value => !value) }}
        >
          <MaterialFileIcon name={baseName(file.path)} size={18} className={css.icon} />
          <span className={css.name} title={file.path}>{baseName(file.path)}</span>
          <span className={css.delta}>
            <span className={css.added}>+{file.linesAdded}</span>
            <span className={css.removed}>−{file.linesRemoved}</span>
          </span>
          <svg className={css.chevron} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {error !== undefined && <p className={css.error} role="alert">{error}</p>}
        {open && (
          <>
            <div className={css.diff} data-review-diff>
              {rows.length === 0 && <p className={css.noDiff}>{t('review.noDiff')}</p>}
              {rows.map((row, index) => row.kind === 'gap'
                ? <div key={index} className={css.gap}>{t('review.hiddenLines', { count: row.hidden ?? 0 })}</div>
                : (
                  <div key={index} className={row.kind === 'add' ? css.add : css.del}>
                    <span className={css.sign} aria-hidden="true">{row.kind === 'add' ? '+' : '−'}</span>
                    <span className={css.code}>{row.text}</span>
                  </div>
                ))}
            </div>
            <div className={css.actions} data-review-actions>
              <button type="button" className={css.undoAction} disabled={busy} onClick={() => { onVerdict('undo') }}>
                {t('review.undo')}
              </button>
              <button type="button" className={css.keepAction} disabled={busy} onClick={() => { onVerdict('keep') }}>
                {t('review.keep')}
              </button>
            </div>
          </>
        )}
      </div>
    </li>
  )
}

/** Props of {@link ReviewSheet}. */
export interface ReviewSheetProps {
  readonly open: boolean
  readonly onClose: () => void
  /** Files still awaiting a decision. */
  readonly files: readonly EditedFile[]
  /** Paths whose undo is in flight. */
  readonly busy: ReadonlySet<string>
  /** Undo failures by path, already localized. */
  readonly errors: ReadonlyMap<string, string>
  readonly onKeep: (paths: readonly string[]) => void
  readonly onUndo: (paths: readonly string[]) => void
  readonly t: Translate
}

/**
 * Render the review sheet.
 * @param props - pending files, in-flight and failed paths, and the keep/undo verbs.
 * @returns the sheet, or null while closed.
 */
export function ReviewSheet({ open, onClose, files, busy, errors, onKeep, onUndo, t }: ReviewSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title={t('review.sheetTitle')} heading>
      <p className={css.hint}>{files.length === 0 ? t('review.allReviewed') : t('review.sheetHint')}</p>
      <ul className={css.list}>
        {files.map(file => (
          <SwipeCard
            key={file.path}
            file={file}
            busy={busy.has(file.path)}
            error={errors.get(file.path)}
            onVerdict={(verdict) => { if (verdict === 'keep') onKeep([file.path]); else onUndo([file.path]) }}
            t={t}
          />
        ))}
      </ul>
    </BottomSheet>
  )
}
