/**
 * The Review and Files rows of the header's Overview menu.
 *
 * Both are one click from the right Sidebar: a row opens its tab in the
 * session it was drawn for, and the panel expands in the same step. Review
 * carries the session's total `+N −M` beside its label when the change
 * journal measured one, read once each time the menu opens — a row only exists
 * while the menu is showing, so there is nothing to keep fresh in the
 * background.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChangeCounts, IconBranchOutline16, IconEditOutline16, IconFolderOpenOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { GitPanelRemote } from './git-face.ts'
import css from './OverviewRows.module.css'

/** What the rows ask of the plugin that registered them. */
export interface OverviewRowsInjected {
  /** Open a page type of one session in the right Sidebar, optionally landing on its review view. */
  readonly openTab: (sessionId: SessionId, kind: string, options?: { readonly review?: boolean }) => void
  /** Read the session's measured change totals, or `undefined` when none were measured. */
  readonly readTotals: (sessionId: SessionId, signal: AbortSignal) => Promise<Totals | undefined>
}

/** Summed line counts of the session's changes. */
export interface Totals {
  readonly added: number
  readonly removed: number
}

/** A row's composed props: the owner's dismiss, the plugin's operations, and copy. */
export type OverviewRowProps =
  & PropsRuntime<'sidebar.right.overview.nav'>
  & OverviewRowsInjected
  & PropsLocale<'sidebarFiles'>

/**
 * Bind the totals read to one Remote face.
 * @param remote - the Client Remote carrying `workspaceGit.sessionStatus`.
 * @returns the read the Review row calls when the menu opens.
 */
export function totalsReader(
  remote: Pick<GitPanelRemote['workspaceGit'], 'sessionStatus'>,
): OverviewRowsInjected['readTotals'] {
  return async (sessionId, signal) => {
    const result = await remote.sessionStatus(sessionId, signal)
    if (!result.ok || !result.value.available) return undefined
    let added = 0
    let removed = 0
    let measured = false
    for (const change of result.value.entries) {
      if (change.linesAdded !== undefined) { added += change.linesAdded; measured = true }
      if (change.linesRemoved !== undefined) { removed += change.linesRemoved; measured = true }
    }
    return measured ? { added, removed } : undefined
  }
}

/** The Review row: opens Source Control and shows the session's change totals. */
export function ReviewRow({ sessionId, dismiss, openTab, readTotals, t }: OverviewRowProps): ReactNode {
  const [totals, setTotals] = useState<Totals | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    void readTotals(sessionId, controller.signal).then((read) => {
      if (!controller.signal.aborted) setTotals(read)
    })
    return () => { controller.abort() }
  }, [sessionId, readTotals])
  return (
    <button
      type="button"
      role="menuitem"
      data-overview-row
      data-overview-row-id="review"
      onClick={() => { openTab(sessionId, 'files', { review: true }); dismiss() }}
    >
      <IconEditOutline16 />
      <span className={css.grow}>{t('overview.review')}</span>
      {totals !== undefined && (totals.added > 0 || totals.removed > 0) && (
        <ChangeCounts
          added={totals.added}
          removed={totals.removed}
          describeAdded={count => t('git.count.added', { count })}
          describeRemoved={count => t('git.count.removed', { count })}
        />
      )}
    </button>
  )
}

/** The Files row: opens the workspace file tree. */
export function FilesRow({ sessionId, dismiss, openTab, t }: OverviewRowProps): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      data-overview-row
      data-overview-row-id="files"
      onClick={() => { openTab(sessionId, 'files'); dismiss() }}
    >
      <IconFolderOpenOutline16 />
      <span className={css.grow}>{t('type.label')}</span>
    </button>
  )
}

/** The Git Control row: opens Source Control in the right Sidebar. */
export function GitControlRow({ sessionId, dismiss, openTab, t }: OverviewRowProps): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      data-overview-row
      data-overview-row-id="git-control"
      onClick={() => { openTab(sessionId, 'git-tree'); dismiss() }}
    >
      <IconBranchOutline16 />
      <span className={css.grow}>{t('overview.gitControl')}</span>
    </button>
  )
}
