/**
 * Workspace undo dialog. It opens on one turn, asks the host for a dry run, and
 * shows what would change in plain words: the files, the ones the user edited
 * since, and the tools the journal cannot see. Each restorable file has an
 * Undo checkbox; kept files stay changed and the turn stays available. One
 * primary action applies the selection; skipping conflicts and overwriting the
 * user's edits appear only when needed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { UndoReport, UndoRequest, UndoTurnsCall } from '../contract/undo.ts'
import { ChangeCounts } from '@eddym06/traceagent-client-ui-primitives'
import css from './undo-dialog.module.css'

/** One turn the dialog can undo from. */
export interface UndoTurnRow {
  /** One-based turn index. */
  readonly turn: number
  /** Journal coverage the turn reported. */
  readonly state: 'tracking' | 'partial' | 'unavailable' | 'unknown'
  /** Machine-readable reasons the turn reported. */
  readonly reasons: readonly string[]
  /** Tools the turn ran that may change files outside the journal. */
  readonly untrackedTools: readonly string[]
  /** The turn recorded no file. */
  readonly empty?: boolean
}

export interface UndoDialogProps {
  /** Session whose workspace is restored. */
  readonly sessionId: UndoRequest['sessionId']
  /** The turn the user clicked first, then every later turn that reported coverage. */
  readonly turns: readonly UndoTurnRow[]
  /** Whether a turn is still running, which keeps every action disabled. */
  readonly busy: boolean
  /** Host undo call. */
  readonly undoTurns: UndoTurnsCall
  /** Copy resolver of the Chat namespace. */
  readonly t: ChatViewSlotProps['t']
  /** Close the dialog and return focus to its trigger. */
  readonly onClose: () => void
  /** Called once with the restored range after a successful undo. */
  readonly onUndone?: (range: { readonly from: number; readonly through: number }) => void
  /** Finish an empty, fully covered undo automatically when resending a message. */
  readonly autoEmpty?: boolean
  /** The dialog was opened to run a turn again, so that can happen without undoing any file. */
  readonly resend?: { readonly onKeepFiles: () => void }
}

type View =
  | { readonly kind: 'loading' }
  | { readonly kind: 'plan'; readonly report: UndoReport; readonly retry: boolean }
  | { readonly kind: 'done'; readonly report: UndoReport; readonly partial?: boolean }
  | { readonly kind: 'already' }
  | { readonly kind: 'error'; readonly reason: string | undefined; readonly message: string; readonly danger: boolean }

/**
 * Human text for one conflict reason.
 * @param reason - the journal's reason constant.
 * @param t - copy resolver of the Chat namespace.
 * @returns the localized phrase, or a generic one for an unknown reason.
 */
export function reasonText(reason: string, t: ChatViewSlotProps['t']): string {
  switch (reason) {
    case 'content-changed': return t('undo.reason.content-changed')
    case 'recreated': return t('undo.reason.recreated')
    case 'shell-origin-unknown': return t('undo.reason.shellOriginUnknown')
    case 'symlink': return t('undo.reason.symlink')
    case 'not-a-file': return t('undo.reason.not-a-file')
    case 'prior-unavailable': return t('undo.reason.prior-unavailable')
    case 'too-large': return t('undo.reason.too-large')
    case 'unreadable': return t('undo.reason.unreadable')
    case 'modified-between-turns': return t('undo.reason.modified-between-turns')
    default: return t('undo.reason.other')
  }
}

/**
 * Human sentence for a refused undo.
 * @param reason - the host's machine-readable refusal reason.
 * @param t - copy resolver of the Chat namespace.
 * @returns a localized sentence, or the generic one that names the reason.
 */
export function refusalText(reason: string, t: ChatViewSlotProps['t']): string {
  switch (reason) {
    case 'turn-open': return t('undo.error.turn-open')
    case 'undo-in-progress': return t('undo.error.undo-in-progress')
    case 'turn-interrupted': return t('undo.error.turn-interrupted')
    case 'turn-partial': return t('undo.error.turn-partial')
    case 'undone-in-range': return t('undo.error.undone-in-range')
    case 'turn-corrupt': return t('undo.error.turn-corrupt')
    case 'turn-unavailable': return t('undo.error.turn-unavailable')
    case 'turn-unknown': return t('undo.error.turn-unknown')
    case 'not-in-place': return t('undo.error.not-in-place')
    case 'not-partial': return t('undo.error.not-partial')
    default: return t('undo.error.unavailable', { reason })
  }
}

/** Message of an unknown thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Machine-readable reason a refused undo carried, when it carried one. */
function reasonOf(error: unknown): string | undefined {
  const details = (error as { rpcError?: { details?: { reason?: unknown } } }).rpcError?.details
  return typeof details?.reason === 'string' ? details.reason : undefined
}

/** Whether a failure says the workspace may be half restored. */
function isDangerous(error: unknown): boolean {
  const details = (error as { rpcError?: { details?: { rollbackFailed?: unknown } } }).rpcError?.details
  return Array.isArray(details?.rollbackFailed) && details.rollbackFailed.length > 0
}

/** Directory part and file name of a workspace-relative path. */
function splitPath(path: string): { readonly dir: string; readonly name: string } {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? { dir: '', name: path } : { dir: path.slice(0, cut + 1), name: path.slice(cut + 1) }
}

function Icon({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const UndoGlyph = () => <Icon><path d="M4 8h8a4 4 0 0 1 0 8H8" /><path d="M7 4 3.5 8 7 12" /></Icon>
const CheckGlyph = () => <Icon><path d="m4.5 10.5 3.5 3.5 7.5-8" /></Icon>
const AlertGlyph = () => <Icon><path d="M10 3.5 17 16H3z" /><path d="M10 8.5v3.5" /><path d="M10 14.2h.01" /></Icon>
const InfoGlyph = () => <Icon><circle cx="10" cy="10" r="7" /><path d="M10 9v4.5" /><path d="M10 6.5h.01" /></Icon>
const CloseGlyph = () => <Icon><path d="m5 5 10 10M15 5 5 15" /></Icon>

/** One file row: an optional Undo checkbox, directory dimmed, name strong, and an action label. */
function FileRow({ path, badge, tone, note, selectable, describeAdded, describeRemoved, linesAdded, linesRemoved }: {
  readonly path: string
  readonly badge: string
  readonly tone: 'restore' | 'remove' | 'conflict' | 'kept'
  readonly note?: string
  /** Measured lines added, absent when the turn's change was never measured. */
  readonly linesAdded?: number | undefined
  /** Measured lines removed, under the same condition. */
  readonly linesRemoved?: number | undefined
  /** Localized sentence for one added count. */
  readonly describeAdded: (count: number) => string
  /** Localized sentence for one removed count. */
  readonly describeRemoved: (count: number) => string
  readonly selectable?: {
    readonly checked: boolean
    readonly disabled: boolean
    readonly label: string
    readonly onToggle: () => void
  }
}) {
  const { dir, name } = splitPath(path)
  return (
    <li className={css.row} data-tone={tone} data-kept={selectable !== undefined && !selectable.checked ? '' : undefined}>
      {selectable !== undefined && (
        <input
          type="checkbox"
          className={css.check}
          checked={selectable.checked}
          disabled={selectable.disabled}
          aria-label={selectable.label}
          onChange={selectable.onToggle}
        />
      )}
      <span className={css.rowMain}>
        <span className={css.path} title={path}>
          {dir !== '' && <span className={css.dir}>{dir}</span>}
          <span className={css.name}>{name}</span>
        </span>
        {note !== undefined && <span className={css.note}>{note}</span>}
      </span>
      <ChangeCounts
        added={linesAdded}
        removed={linesRemoved}
        describeAdded={describeAdded}
        describeRemoved={describeRemoved}
      />
      <span className={css.pill} data-tone={tone}>{badge}</span>
    </li>
  )
}

/**
 * Sum the counts the section's own rows carry.
 *
 * The section heading names the files listed under it, so it adds exactly those
 * rows: a file the source could not measure contributes nothing, and the
 * heading keeps equalling the rows even when the Host report carries a total of
 * its own that describes a different set.
 * @param rows - the files the section lists.
 * @returns the summed counts, each absent when no row measured it.
 */
export function sumLineCounts(
  rows: readonly { readonly linesAdded?: number | undefined; readonly linesRemoved?: number | undefined }[],
): { readonly added?: number; readonly removed?: number } {
  let added: number | undefined
  let removed: number | undefined
  for (const row of rows) {
    if (row.linesAdded !== undefined) added = (added ?? 0) + row.linesAdded
    if (row.linesRemoved !== undefined) removed = (removed ?? 0) + row.linesRemoved
  }
  return {
    ...added === undefined ? {} : { added },
    ...removed === undefined ? {} : { removed },
  }
}

/**
 * Render the workspace undo dialog.
 * @param props - session, turns, busy flag, undo call, copy, and handlers.
 */
export function UndoDialog({ sessionId, turns, busy, undoTurns, t, onClose, onUndone, autoEmpty = false, resend }: UndoDialogProps) {
  const first = turns[0]?.turn ?? 1
  const last = turns.at(-1)?.turn ?? first
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [working, setWorking] = useState(false)
  const [confirmingForce, setConfirmingForce] = useState(false)
  /** Paths the user chose to keep changed; every other restorable file is undone. */
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set())
  const dialogRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const onUndoneRef = useRef(onUndone)
  onUndoneRef.current = onUndone

  // The dialog names each measured count in its own words; the pair itself is
  // composed by the shared ChangeCounts primitive.
  const describeAdded = useCallback((count: number): string => t('undo.lines.added', { count }), [t])
  const describeRemoved = useCallback((count: number): string => t('undo.lines.removed', { count }), [t])

  const coverage = useMemo(() => ({
    interrupted: turns.some(row => row.reasons.includes('interrupted')),
    partial: turns.some(row => row.state === 'partial' || row.state === 'unavailable'),
    untracked: [...new Set(turns.flatMap(row => row.untrackedTools))],
  }), [turns])

  const failure = useCallback((error: unknown): View => {
    const reason = reasonOf(error)
    return {
      kind: 'error',
      reason,
      message: reason === undefined ? t('undo.error.failed', { message: messageOf(error) }) : refusalText(reason, t),
      danger: isDangerous(error),
    }
  }, [t])

  // The plan is what the user decides on, so it is computed when the dialog opens.
  useEffect(() => {
    const alive = { current: true }
    const isAlive = (): boolean => alive.current
    void (async () => {
      try {
        const report = await undoTurns({ sessionId, fromTurn: first, dryRun: true })
        if (isAlive() && autoEmpty
          && report.applied.length === 0 && report.conflicts.length === 0 && report.skipped === 0
          && (report.untracked?.length ?? 0) === 0 && report.recovered === undefined) {
          const result = await undoTurns({ sessionId, fromTurn: first })
          if (isAlive() && result.conflicts.length === 0 && result.skipped === 0
            && (result.untracked?.length ?? 0) === 0 && result.recovered === undefined) {
            onUndoneRef.current?.({ from: first, through: last })
            return
          }
          if (isAlive()) setView({ kind: 'plan', report: result, retry: false })
          return
        }
        if (isAlive()) {
          setKept(new Set())
          setView({ kind: 'plan', report, retry: false })
        }
      } catch (error) {
        if (reasonOf(error) !== 'already-undone') {
          if (alive.current) setView(failure(error))
          return
        }
        // A partial undo leaves skipped files that can still be retried; anything else is done.
        try {
          const report = await undoTurns({ sessionId, fromTurn: first, dryRun: true, retryConflicts: true })
          if (alive.current) {
            if (report.applied.length > 0 || report.conflicts.length > 0) {
              setKept(new Set())
              setView({ kind: 'plan', report, retry: true })
            } else {
              setView({ kind: 'already' })
            }
          }
        } catch {
          if (alive.current) setView({ kind: 'already' })
        }
      }
    })()
    return () => { alive.current = false }
  }, [autoEmpty, failure, first, last, sessionId, undoTurns])

  const run = useCallback(async (request: Omit<UndoRequest, 'sessionId' | 'fromTurn'>): Promise<void> => {
    setWorking(true)
    setConfirmingForce(false)
    try {
      const report = await undoTurns({ sessionId, fromTurn: first, ...request })
      // Conflicts that appeared since the plan: show them instead of reporting success.
      if (report.applied.length === 0 && report.conflicts.length > 0) {
        setKept(new Set())
        setView({ kind: 'plan', report, retry: request.retryConflicts === true })
      } else if (report.recovered !== undefined) {
        setView({ kind: 'error', reason: 'recovered', message: t('undo.recovered'), danger: false })
      } else {
        // A path-scoped apply leaves the turn pending; the tail keeps its undo action.
        setView({ kind: 'done', report, ...request.paths === undefined ? {} : { partial: true } })
        if (request.paths === undefined && report.conflicts.length === 0) onUndone?.({ from: first, through: last })
      }
    } catch (error) {
      setView(failure(error))
    } finally {
      setWorking(false)
    }
  }, [failure, first, last, onUndone, sessionId, t, undoTurns])

  // Focus moves into the dialog, Tab stays inside it, and Escape closes.
  useEffect(() => {
    headingRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab') return
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, textarea')
      if (focusable === undefined || focusable.length === 0) return
      const firstEl = focusable[0] as HTMLElement
      const lastEl = focusable[focusable.length - 1] as HTMLElement
      if (event.shiftKey && document.activeElement === firstEl) { event.preventDefault(); lastEl.focus() }
      else if (!event.shiftKey && document.activeElement === lastEl) { event.preventDefault(); firstEl.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [onClose])

  const later = turns.length - 1
  const disabled = busy || working
  const plan = view.kind === 'plan' ? view : undefined
  const report = plan?.report ?? (view.kind === 'done' ? view.report : undefined)
  const conflicts = report?.conflicts ?? []
  const files = report?.applied ?? []
  // The heading adds the rows it names, never a separate Host total.
  const totals = sumLineCounts(files)
  const untracked = report?.untracked ?? coverage.untracked
  const hasConflicts = conflicts.length > 0
  const tone = view.kind === 'error' ? (view.danger ? 'danger' : 'warn') : view.kind === 'done' ? 'ok' : 'accent'
  const selected = files.filter(file => !kept.has(file.path))
  const allSelected = selected.length === files.length
  const selectable = plan !== undefined && !plan.retry
  const toggle = (path: string): void => {
    setKept((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  // Running the turn again is the main action then; undoing files is the alternative.
  const undoClass = resend === undefined ? css.primary : css.button
  let primary: ReactNode = null
  if (plan !== undefined && files.length > 0) {
    if (plan.retry) {
      primary = <button type="button" className={undoClass} disabled={disabled} onClick={() => { void run({ retryConflicts: true, ...hasConflicts ? { partial: true } : {} }) }}>{t('undo.retry')}</button>
    } else if (selected.length === 0) {
      primary = <button type="button" className={undoClass} disabled>{t('undo.applySelected', { count: 0 })}</button>
    } else if (allSelected) {
      primary = hasConflicts
        ? <button type="button" className={undoClass} disabled={disabled} onClick={() => { void run({ partial: true }) }}>{t('undo.applyPartial')}</button>
        : (
          <button type="button" className={undoClass} disabled={disabled} title={busy ? t('undo.busy') : undefined} onClick={() => { void run({}) }}>
            {t('undo.apply', { count: files.length })}
          </button>
        )
    } else {
      const paths = selected.map(file => file.path)
      primary = (
        <button
          type="button"
          className={undoClass}
          disabled={disabled}
          title={busy ? t('undo.busy') : undefined}
          onClick={() => { void run({ paths, partial: true }) }}
        >
          {t('undo.applySelected', { count: selected.length })}
        </button>
      )
    }
  }

  return (
    <div
      className={css.backdrop}
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div
        ref={dialogRef}
        className={css.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="undo-dialog-title"
        aria-describedby="undo-dialog-subtitle"
        aria-busy={view.kind === 'loading' || working}
        data-undo-state={coverage.partial ? 'partial' : 'tracking'}
        data-view={view.kind === 'done' && view.partial === true ? 'done-partial' : view.kind}
      >
        <header className={css.header}>
          <span className={css.headIcon} data-tone={tone}><UndoGlyph /></span>
          <div className={css.headText}>
            <h2 ref={headingRef} id="undo-dialog-title" tabIndex={-1} className={css.title}>{resend === undefined ? t('undo.title') : t('resend.title', { turn: first })}</h2>
            <p id="undo-dialog-subtitle" className={css.subtitle}>
              {resend !== undefined ? t('resend.subtitle')
                : later > 0 ? t('undo.subtitleMore', { turn: first, count: later }) : t('undo.subtitle', { turn: first })}
            </p>
          </div>
          <button type="button" className={css.close} aria-label={t('undo.closeDialog')} onClick={onClose}><CloseGlyph /></button>
        </header>

        <div className={css.body} aria-live="polite">
          {view.kind === 'loading' && (
            <div className={css.loading} role="status">
              <span className={css.skeleton} />
              <span className={css.skeleton} data-short="" />
              <span className={css.srOnly}>{t('undo.checking')}</span>
            </div>
          )}

          {(coverage.interrupted || (coverage.partial && (
            plan === undefined || files.length > 0 || hasConflicts || (plan.report.untracked?.length ?? 0) > 0
          ))) && (view.kind === 'plan' || view.kind === 'loading') && (
            <p className={css.banner} data-tone="warn">
              <AlertGlyph />
              <span>{coverage.interrupted ? t('undo.warning.interrupted') : t('undo.warning.partial')}</span>
            </p>
          )}

          {view.kind === 'error' && (
            <p className={css.banner} data-tone={view.danger ? 'danger' : 'warn'} role="alert">
              <AlertGlyph />
              <span>
                <strong>{t('undo.error.title')}</strong>
                <span className={css.bannerText}>{view.message}{view.danger ? ` ${t('undo.error.rollback')}` : ''}</span>
              </span>
            </p>
          )}

          {view.kind === 'already' && (
            <div className={css.state}>
              <span className={css.stateIcon} data-tone="ok"><CheckGlyph /></span>
              <strong>{t('undo.already.title')}</strong>
              <span className={css.stateText}>{t('undo.already.body')}</span>
            </div>
          )}

          {view.kind === 'done' && (
            <div className={css.state} role="status">
              <span className={css.stateIcon} data-tone="ok"><CheckGlyph /></span>
              <strong>{view.partial === true ? t('undo.done.partialTitle') : t('undo.done.title')}</strong>
              <span className={css.stateText}>
                {view.partial === true
                  ? t('undo.done.partialBody', { count: view.report.applied.length })
                  : t('undo.done.body', { count: view.report.applied.length })}
                {view.report.conflicts.length > 0 ? ` ${t('undo.done.skipped', { count: view.report.conflicts.length })}` : ''}
              </span>
            </div>
          )}

          {plan !== undefined && files.length === 0 && !hasConflicts && (
            <div className={css.state}>
              <span className={css.stateIcon} data-tone="neutral"><InfoGlyph /></span>
              <strong>{t('undo.empty.title')}</strong>
              <span className={css.stateText}>{t('undo.empty.body')}</span>
            </div>
          )}

          {files.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>
                {view.kind === 'done' ? t('undo.done.files') : t('undo.plan.heading', { count: files.length })}
                <ChangeCounts
                  added={totals.added}
                  removed={totals.removed}
                  describeAdded={describeAdded}
                  describeRemoved={describeRemoved}
                />
              </h3>
              {selectable && <p className={css.help}>{t('undo.review.help')}</p>}
              <ul className={css.list}>
                {files.map(file => (
                  <FileRow
                    key={file.path}
                    path={file.path}
                    {...file.origin === 'shell-comparison' ? { note: t('undo.origin.shell') } : {}}
                    linesAdded={file.linesAdded}
                    linesRemoved={file.linesRemoved}
                    describeAdded={describeAdded}
                    describeRemoved={describeRemoved}
                    tone={selectable && kept.has(file.path) ? 'kept' : file.action === 'removed' ? 'remove' : 'restore'}
                    badge={selectable && kept.has(file.path)
                      ? t('undo.badge.keep')
                      : file.action === 'removed' ? t('undo.badge.remove') : t('undo.badge.restore')}
                    {...selectable
                      ? {
                        selectable: {
                          checked: !kept.has(file.path),
                          disabled,
                          label: t('undo.selectFile', { path: file.path }),
                          onToggle: () => { toggle(file.path) },
                        },
                      }
                      : {}}
                  />
                ))}
              </ul>
            </section>
          )}

          {hasConflicts && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>{t('undo.conflicts.heading')}</h3>
              <p className={css.help}>{t('undo.conflicts.help')}</p>
              <ul className={css.list}>
                {conflicts.map(conflict => (
                  <FileRow
                    key={conflict.path}
                    path={conflict.path}
                    describeAdded={describeAdded}
                    describeRemoved={describeRemoved}
                    tone="conflict"
                    badge={t('undo.badge.conflict')}
                    note={conflict.external === undefined
                      ? reasonText(conflict.reason, t)
                      : `${reasonText(conflict.reason, t)} (${t(`undo.external.${conflict.external.phase}`)})`}
                  />
                ))}
              </ul>
            </section>
          )}

          {untracked.length > 0 && (view.kind === 'plan' || view.kind === 'done')
            && (files.length > 0 || hasConflicts || (plan?.report.untracked?.length ?? 0) > 0) && (
            <p className={css.banner} data-tone="info">
              <InfoGlyph />
              <span>
                <strong>{t('undo.untracked.heading')}</strong>
                <span className={css.bannerText}>{t('undo.untracked.body', { tools: untracked.join(', ') })}</span>
              </span>
            </p>
          )}
        </div>

        <footer className={css.footer}>
          {confirmingForce ? (
            <div className={css.confirm} role="alertdialog" aria-label={t('undo.force')}>
              <p>{t('undo.forceConfirm')}</p>
              <div className={css.confirmActions}>
                <button type="button" className={css.button} onClick={() => { setConfirmingForce(false) }}>{t('undo.back')}</button>
                <button type="button" className={css.danger} disabled={disabled} onClick={() => { void run({ force: true, ...plan?.retry === true ? { retryConflicts: true } : {} }) }}>
                  {t('undo.forceConfirmAction')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {plan !== undefined && hasConflicts && (
                <button type="button" className={css.link} disabled={disabled} onClick={() => { setConfirmingForce(true) }}>
                  {t('undo.force')}
                </button>
              )}
              <span className={css.spacer} />
              {view.kind === 'done' || view.kind === 'already' || view.kind === 'error' || (plan !== undefined && files.length === 0)
                ? <button type="button" className={undoClass} onClick={onClose}>{view.kind === 'done' ? t('undo.done.close') : t('undo.close')}</button>
                : (
                  <>
                    <button type="button" className={css.button} onClick={onClose}>{t('undo.cancel')}</button>
                    {primary}
                  </>
                )}
              {resend !== undefined && view.kind !== 'loading' && (
                <button type="button" className={css.primary} disabled={disabled} onClick={resend.onKeepFiles}>
                  {t('resend.keepFiles')}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
