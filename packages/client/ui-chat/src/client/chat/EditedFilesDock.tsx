/**
 * Edited-files bar above the composer: summarizes the latest completed Turn's
 * file edits, lets the user keep them or undo them, and confirms every undo in
 * an island that lists the files one by one. A Turn with changes the journal did
 * not record is undone from the Turn's undo dialog, which shows that plan first.
 */
import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  Button, IconCheckOutline14, IconChevronDownOutline14, MaterialFileIcon, Modal, useMobilePresentation,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { UndoTurnsCall } from '../contract/undo.ts'
import { baseName } from './activity-labels.ts'
import { reviewRows } from './mobile-review.ts'
import { collectEdits, restoredPaths, type EditedFile, type ReviewDecisionStore } from './review-edits.ts'
import { UndoDialog } from './undo-dialog.tsx'
import { undoRowsOf } from './undo-rows.ts'
import { workspaceModeOf } from './workspace-mode.ts'
import { useActivityNodes } from './use-activity-nodes.ts'
import { ReviewSheet } from './ReviewSheet.tsx'
import css from './EditedFilesDock.module.css'

/** Outcome of one undo request, as the dock reports it to the user. */
export interface RevertOutcome {
  /** Paths restored to their pre-Turn state. */
  readonly reverted: readonly string[]
  /** Paths left unchanged with a localizable cause. */
  readonly failed: readonly { readonly path: string; readonly reason: 'unavailable' | 'failed' }[]
  /** Nothing was restored: the Turn made changes the journal did not record, so its undo dialog must show the plan first. */
  readonly plan?: true
}

/** Copy key that explains each reason a file stayed as it was. */
const REVERT_FAILURE_COPY = {
  unavailable: 'review.unavailable',
  failed: 'review.failed',
} as const satisfies Record<RevertOutcome['failed'][number]['reason'], string>

/** Injected face of the dock entry. */
export interface EditedFilesInjected {
  /** The session's keep/undo decisions. */
  readonly decisions: ReviewDecisionStore
  /**
   * Restore files of one Turn to the state they had when it started.
   * @param turn - Turn number.
   * @param paths - files to restore.
   */
  readonly revert: (turn: number, paths: readonly string[]) => Promise<RevertOutcome>
  /** Host undo call behind the Turn's undo dialog. */
  readonly undoTurns: UndoTurnsCall
}

/** Full props of the dock entry. */
export type EditedFilesDockProps =
  PropsRuntime<'conversation.input.dock'>
  & InjectFace<EditedFilesInjected>
  & PropsLocale<'chat'>

type Translate = EditedFilesDockProps['t']

function Delta({ file }: { file: EditedFile }) {
  return (
    <span className={css.delta}>
      <span className={css.added}>+{file.linesAdded}</span>
      <span className={css.removed}>−{file.linesRemoved}</span>
    </span>
  )
}

interface UndoIslandProps {
  readonly files: readonly EditedFile[]
  readonly restored: ReadonlySet<string>
  readonly busy: ReadonlySet<string>
  readonly errors: ReadonlyMap<string, string>
  readonly onUndo: (paths: readonly string[]) => void
  readonly onClose: () => void
  readonly t: Translate
}

/** Confirmation island: every file of the request with its own Undo button and one Undo-all footer. */
function UndoIsland({ files, restored, busy, errors, onUndo, onClose, t }: UndoIslandProps) {
  const pending = files.filter(file => !restored.has(file.path))
  return (
    <Modal
      open
      onClose={onClose}
      title={t('review.dialogTitle')}
      closeLabel={t('review.close')}
      description={t('review.dialogHint')}
      className={css.island}
      footer={(
        <div className={css.footer}>
          <Button variant="outline" onClick={onClose}>{t('review.cancel')}</Button>
          {files.length > 1 && (
            <Button
              variant="primary"
              disabled={pending.length === 0 || busy.size > 0}
              onClick={() => { onUndo(pending.map(file => file.path)) }}
            >
              {t('review.undoAll')}
            </Button>
          )}
        </div>
      )}
    >
      <ul className={css.islandList}>
        {files.map((file) => {
          const done = restored.has(file.path)
          const error = errors.get(file.path)
          return (
            <li key={file.path} className={css.islandRow} data-restored={done || undefined}>
              <MaterialFileIcon name={baseName(file.path)} size={16} className={css.icon} />
              <span className={css.fileText} title={file.path}>
                <span className={css.fileName}>{baseName(file.path)}</span>
                {error !== undefined && <span className={css.error} role="alert">{error}</span>}
              </span>
              <Delta file={file} />
              {done
                ? <span className={css.done}><IconCheckOutline14 />{t('review.restored')}</span>
                : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy.has(file.path)}
                    onClick={() => { onUndo([file.path]) }}
                  >
                    {busy.has(file.path) ? t('review.restoring') : t('review.undo')}
                  </Button>
                )}
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}

/** The undo dialog of one Turn; every file it restores counts as undone in the bar too. */
function TurnUndoDialog({ turn, edits, sessionId, useChat, decisions, undoTurns, onClose, t }: Pick<
  EditedFilesDockProps, 'sessionId' | 'useChat' | 'decisions' | 'undoTurns' | 't'
> & { readonly turn: number; readonly edits: readonly EditedFile[]; readonly onClose: () => void }) {
  const rows = useChat(undoRowsOf)
  const undo = useCallback<UndoTurnsCall>(async (request) => {
    const report = await undoTurns(request)
    if (request.dryRun !== true) decisions.markReverted(turn, restoredPaths(edits.map(file => file.path), report))
    return report
  }, [decisions, edits, turn, undoTurns])
  return (
    <UndoDialog
      sessionId={sessionId}
      turns={rows.filter(row => row.turn === turn)}
      busy={false}
      undoTurns={undo}
      t={t}
      onClose={onClose}
    />
  )
}

/**
 * Dock entry: the bar, its per-file dropdown, and the undo island.
 * @param props - slot runtime, injected decisions and revert verb, and the locale seat.
 * @returns the bar, or null while the session runs, the latest turn is unfinished, or nothing is pending.
 */
export const EditedFilesDock = memo(function EditedFilesDock({
  useChat, useSession, useSessionPendingInteraction, sessionId, decisions, revert, undoTurns, t,
}: EditedFilesDockProps) {
  const mobile = useMobilePresentation()
  const awaitingUser = useSessionPendingInteraction(snapshot => snapshot.get(sessionId) !== undefined)
  const running = useSession(session => session.running)
  const turn = useChat(snapshot => snapshot.timeline.turnOrder.at(-1))
  const ended = useChat(snapshot => turn !== undefined && snapshot.legacy.turnEnds.has(turn))
  // The files of a turn copied from another Session are this one's starting point, unless a checkpoint can restore them.
  const settled = useChat((snapshot) => {
    const location = turn === undefined ? undefined : snapshot.timeline.turns.get(turn)
    return location?.inherited === true && workspaceModeOf(location) === null
  })
  const keys = useChat(snapshot => turn === undefined ? [] : snapshot.locations.getTurn(turn))
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const nodes = useActivityNodes(nodeStore, keys)
  const edits = useMemo(() => collectEdits(nodes), [nodes])
  const decided = useSyncExternalStore(
    decisions.subscribe,
    () => decisions.snapshot(turn ?? 0),
    () => decisions.snapshot(turn ?? 0),
  )
  const [expanded, setExpanded] = useState(false)
  const [previewPath, setPreviewPath] = useState<string | undefined>()
  const [sheet, setSheet] = useState(false)
  const [island, setIsland] = useState<readonly string[] | undefined>()
  const [planTurn, setPlanTurn] = useState<number | undefined>()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())

  const pending = edits.filter(file => !decided.kept.has(file.path) && !decided.reverted.has(file.path))
  const islandFiles = island === undefined ? [] : edits.filter(file => island.includes(file.path))

  const undo = (paths: readonly string[]): void => {
    if (turn === undefined) return
    setBusy(new Set(paths))
    setErrors(new Map())
    void revert(turn, paths).then((outcome) => {
      decisions.markReverted(turn, outcome.reverted)
      if (outcome.plan === true) {
        setIsland(undefined)
        setSheet(false)
        setPlanTurn(turn)
        return
      }
      setErrors(new Map(outcome.failed.map(failure => [
        failure.path, t(REVERT_FAILURE_COPY[failure.reason]),
      ])))
    }).finally(() => { setBusy(new Set()) })
  }

  // A decided last file leaves nothing to review, so the next turn's edits must not reopen the sheet.
  useEffect(() => {
    if (pending.length === 0) setSheet(false)
  }, [pending.length])

  const closeIsland = (): void => {
    setIsland(undefined)
    setErrors(new Map())
  }

  // On a phone the approval card owns the dock's space.
  if (turn === undefined || settled || running || !ended || (mobile && awaitingUser)) return null
  const added = pending.reduce((sum, file) => sum + file.linesAdded, 0)
  const removed = pending.reduce((sum, file) => sum + file.linesRemoved, 0)
  const showIsland = island !== undefined && islandFiles.length > 0

  return (
    <>
      {pending.length > 0 && (
        <div className={css.root} data-edited-files data-expanded={expanded || undefined}>
          {expanded && (
            <ul className={css.list}>
              {pending.map((file) => {
                const isOpen = previewPath === file.path
                const diffRows = isOpen ? reviewRows(file.hunks ?? [], 18) : []
                return (
                  <li key={file.path} className={css.rowWrap}>
                    <div className={css.row} data-preview-open={isOpen || undefined}>
                      <button
                        type="button"
                        className={css.fileButton}
                        aria-expanded={isOpen}
                        title={file.path}
                        onClick={() => { setPreviewPath(prev => prev === file.path ? undefined : file.path) }}
                      >
                        <MaterialFileIcon name={baseName(file.path)} size={14} className={css.icon} />
                        <span className={css.fileName}>{baseName(file.path)}</span>
                        <Delta file={file} />
                      </button>
                      <Button size="sm" variant="ghost" onClick={() => { setIsland([file.path]) }}>{t('review.undo')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => { decisions.keep(turn, [file.path]) }}>{t('review.keep')}</Button>
                    </div>
                    {isOpen && (
                      <div className={css.diffPreview} data-edited-diff>
                        {diffRows.length === 0 && <p className={css.noDiff}>{t('review.noDiff')}</p>}
                        {diffRows.map((row, index) => row.kind === 'gap'
                          ? <div key={index} className={css.diffGap}>{t('review.hiddenLines', { count: row.hidden ?? 0 })}</div>
                          : (
                            <div key={index} className={row.kind === 'add' ? css.diffAdd : css.diffDel}>
                              <span className={css.diffSign} aria-hidden="true">{row.kind === 'add' ? '+' : '−'}</span>
                              <span className={css.diffCode}>{row.text}</span>
                            </div>
                          ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          <div className={css.bar}>
            <button
              type="button"
              className={css.summary}
              aria-expanded={expanded}
              aria-label={t('review.toggle')}
              onClick={() => { if (mobile) setSheet(true); else setExpanded(value => !value) }}
            >
              <IconChevronDownOutline14 className={css.chevron} />
              <span>{t(pending.length === 1 ? 'review.summary.one' : 'review.summary', { count: pending.length })}</span>
              <span className={css.delta}>
                <span className={css.added}>+{added}</span>
                <span className={css.removed}>−{removed}</span>
              </span>
            </button>
            <div className={css.actions}>
              <Button size="sm" variant="outline" onClick={() => { setIsland(pending.map(file => file.path)) }}>
                {t('review.undo')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => { decisions.keep(turn, pending.map(file => file.path)) }}>
                {t('review.keep')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {mobile && (
        <ReviewSheet
          open={sheet}
          onClose={() => { setSheet(false) }}
          files={pending}
          busy={busy}
          errors={errors}
          onKeep={(paths) => { decisions.keep(turn, paths) }}
          onUndo={undo}
          t={t}
        />
      )}
      {showIsland && (
        <UndoIsland
          files={islandFiles}
          restored={decided.reverted}
          busy={busy}
          errors={errors}
          onUndo={undo}
          onClose={closeIsland}
          t={t}
        />
      )}
      {planTurn === turn && (
        <TurnUndoDialog
          turn={turn}
          edits={edits}
          sessionId={sessionId}
          useChat={useChat}
          decisions={decisions}
          undoTurns={undoTurns}
          onClose={() => { setPlanTurn(undefined) }}
          t={t}
        />
      )}
    </>
  )
})
