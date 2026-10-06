/**
 * The Source Control panel's "Safety copies" fold: the snapshots of uncommitted work the Host keeps, with a way to
 * write one into a folder of the workspace. It owns its own small state and loads only when opened, so a panel
 * nobody looks into here costs nothing.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { WorkspaceGitBackup, WorkspaceGitBackups, WorkspaceGitRestore } from '@eddym06/traceagent-api-workspace-git/types'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import css from './SafetyCopies.module.css'

/** What the fold needs: how to list the copies and how to restore one. */
export interface SafetyCopiesProps {
  readonly list: () => Promise<WorkspaceGitBackups | undefined>
  readonly restore: (ref: string) => Promise<WorkspaceGitRestore | undefined>
  readonly t: PropsLocale<'sidebarFiles'>['t']
}

type View =
  | { readonly status: 'closed' }
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'ready'; readonly entries: readonly WorkspaceGitBackup[]; readonly restored?: { readonly ref: string; readonly where: WorkspaceGitRestore } | 'failed' }

/** The fold itself. */
export function SafetyCopies({ list, restore, t }: SafetyCopiesProps): ReactNode {
  const [view, setView] = useState<View>({ status: 'closed' })

  const open = (): void => {
    setView({ status: 'loading' })
    void list().then(
      (result) => { setView(result === undefined ? { status: 'failed' } : { status: 'ready', entries: result.entries }) },
      () => { setView({ status: 'failed' }) },
    )
  }
  const restoreOne = (entries: readonly WorkspaceGitBackup[], ref: string): void => {
    void restore(ref).then(
      (where) => { setView({ status: 'ready', entries, restored: where === undefined ? 'failed' : { ref, where } }) },
      () => { setView({ status: 'ready', entries, restored: 'failed' }) },
    )
  }

  return (
    <details className={css.root} data-git-safety onToggle={(event) => {
      if (event.currentTarget.open) open()
      else setView({ status: 'closed' })
    }}>
      <summary className={css.summary}>{t('git.safety.title')}</summary>
      {view.status === 'loading' && <p className={css.note}>{t('loading')}</p>}
      {view.status === 'failed' && <p className={css.note} role="alert">{t('git.safety.failed')}</p>}
      {view.status === 'ready' && view.entries.length === 0 && <p className={css.note}>{t('git.safety.empty')}</p>}
      {view.status === 'ready' && view.entries.length > 0 && (
        <>
          <p className={css.note}>{t('git.safety.hint')}</p>
          <ul className={css.list}>
            {view.entries.map(entry => (
              <li key={entry.ref} className={css.item}>
                <span className={css.when}>{new Date(entry.takenAt).toLocaleString()}</span>
                <span className={css.files}>{t('git.safety.files', { count: entry.files })}</span>
                <button type="button" className={css.restore} onClick={() => { restoreOne(view.entries, entry.ref) }}>
                  {t('git.safety.restore')}
                </button>
              </li>
            ))}
          </ul>
          {view.restored === 'failed' && <p className={css.note} role="alert">{t('git.safety.restoreFailed')}</p>}
          {view.restored !== undefined && view.restored !== 'failed' && (
            <p className={css.note} role="status">{t('git.safety.restored', { directory: view.restored.where.directory, count: view.restored.where.files })}</p>
          )}
        </>
      )}
    </details>
  )
}
