/**
 * The changes dock above the composer: what the agent changed in the workspace,
 * with the way to keep it or take it back.
 *
 * One collapsed row states the size of the change — files and total `+N −M` —
 * with Review (open the diffs in the right Sidebar), Undo (the existing
 * per-file undo dialog) and Keep. Opening the row lists every file with its own
 * counts. The list comes from a dry run of the same host undo the turn footer
 * uses, so it names exactly what Undo would touch and nothing the journal did
 * not capture; the dock therefore exists only for in-place sessions whose
 * journal covers the turn, and stays out of the way otherwise.
 *
 * Keep acknowledges, it does not commit: the turns stay undoable from their
 * footers, and the dock returns when a later turn changes more.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ChangeCounts, IconCheckOutline16, IconChevronDownOutline14, IconChevronUpOutline14, IconEditOutline16,
} from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { UndoReport, UndoTurnsCall } from '../contract/undo.ts'
import { keptThroughTurn, markKept, useKeptRevision } from './keep-state.ts'
import { UndoDialog } from './undo-dialog.tsx'
import { undoRowsOf } from './undo-rows.ts'
import { isUndone, markUndone, useUndoneRevision } from './undo-state.ts'
import css from './ChangesDock.module.css'

/** What the dock asks of the plugin that registered it. */
export interface ChangesDockInjected {
  /** Host undo; absent when the deployment has none, which hides the dock. */
  readonly undoTurns: UndoTurnsCall | undefined
  /** Open Source Control (the Review view) for this session in the right Sidebar. */
  readonly openReview: () => void
}

/** The dock's composed props. */
export type ChangesDockProps =
  & PropsRuntime<'conversation.input.dock'>
  & ChangesDockInjected
  & PropsLocale<'chat'>

/** Directory part and file name of a workspace-relative path. */
function splitPath(path: string): { readonly dir: string; readonly name: string } {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? { dir: '', name: path } : { dir: path.slice(0, cut + 1), name: path.slice(cut + 1) }
}

/**
 * Render the changes dock, or nothing while there is nothing to keep or undo.
 * @param props - the owner's session, the injected operations, and Chat copy.
 * @returns the dock card or null.
 */
export function ChangesDock({ sessionId, session, useChat, undoTurns, openReview, t }: ChangesDockProps): ReactNode {
  const allRows = useChat(undoRowsOf)
  const undoneRevision = useUndoneRevision()
  const keptRevision = useKeptRevision()
  const [report, setReport] = useState<UndoReport | undefined>(undefined)
  const [expanded, setExpanded] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)

  // Turns the user has neither kept nor undone: what the dock still offers.
  const pending = useMemo(() => {
    const kept = keptThroughTurn(sessionId)
    return allRows.filter(row => row.turn > kept && !isUndone(sessionId, row.turn))
    // The revisions are the dependencies: both stores are read outside React state.
  }, [allRows, sessionId, undoneRevision, keptRevision])
  const first = pending[0]?.turn
  // A new turn, or a turn that changes its coverage when it seals, is a new reading.
  const signature = pending.map(row => `${row.turn}:${row.state}`).join(',')
  const running = session.running

  useEffect(() => {
    if (undoTurns === undefined || first === undefined || running) return
    let live = true
    undoTurns({
      sessionId, fromTurn: first, dryRun: true, partial: true, allowLimited: true,
    }).then(
      (read) => { if (live) setReport(read) },
      () => { if (live) setReport(undefined) },
    )
    return () => { live = false }
  }, [undoTurns, sessionId, first, signature, running])

  if (undoTurns === undefined || first === undefined) return null
  const files = report?.applied ?? []
  if (files.length === 0) return null

  const added = report?.totalLinesAdded
  const removed = report?.totalLinesRemoved
  const last = pending[pending.length - 1]?.turn ?? first
  const describeAdded = (count: number): string => t('undo.lines.added', { count })
  const describeRemoved = (count: number): string => t('undo.lines.removed', { count })

  return (
    <section className={css.root} data-changes-dock aria-label={t('changes.title')}>
      <div className={css.header}>
        <button
          type="button"
          className={css.summary}
          aria-expanded={expanded}
          onClick={() => { setExpanded(current => !current) }}
        >
          <span className={css.lead} aria-hidden><IconEditOutline16 /></span>
          <span className={css.title}>{t('changes.files', { count: files.length })}</span>
          <ChangeCounts
            added={added}
            removed={removed}
            className={css.counts}
            describeAdded={describeAdded}
            describeRemoved={describeRemoved}
          />
          <span className={css.spacer} />
          <span className={css.chevron} aria-hidden>
            {expanded ? <IconChevronDownOutline14 /> : <IconChevronUpOutline14 />}
          </span>
        </button>
        <span className={css.actions}>
          <button type="button" className={css.review} onClick={openReview}>{t('changes.review')}</button>
          <button
            type="button"
            className={css.undo}
            disabled={running}
            onClick={() => { setDialogOpen(true) }}
          >
            {t('changes.undo')}
          </button>
          <button
            type="button"
            className={css.keep}
            onClick={() => { markKept(sessionId, last) }}
          >
            <IconCheckOutline16 />
            {t('changes.keep')}
          </button>
        </span>
      </div>
      {expanded && (
        <ul className={css.list} data-changes-list>
          {files.map((file) => {
            const { dir, name } = splitPath(file.path)
            return (
              <li key={file.path} className={css.file} data-action={file.action}>
                <button type="button" className={css.fileButton} onClick={openReview} title={file.path}>
                  <span className={css.path}>
                    {dir !== '' && <span className={css.dir}>{dir}</span>}
                    <span className={css.name}>{name}</span>
                  </span>
                  <ChangeCounts
                    added={file.linesAdded}
                    removed={file.linesRemoved}
                    describeAdded={describeAdded}
                    describeRemoved={describeRemoved}
                  />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {dialogOpen && (
        <UndoDialog
          sessionId={sessionId}
          turns={pending}
          busy={running}
          undoTurns={undoTurns}
          t={t}
          onClose={() => { setDialogOpen(false) }}
          onUndone={(range) => { markUndone(sessionId, range) }}
        />
      )}
    </section>
  )
}
