import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Tooltip, IconCloseOutline16, IconCopyOutline16, IconCheckOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { GitPanelTab } from './git-store.ts'
import { layoutHistory } from './git-graph.ts'
import css from './GitPanel.module.css'

/** Read-only history inspector backed by real parent IDs and paginated Git log. */
export function GitHistory({ view, t, select, close, load }: {
  view: GitPanelTab
  t: TranslateNS<'sidebarFiles'>
  select: (hash: string) => void
  close: () => void
  load: (offset: number) => void
}): ReactNode {
  const rows = useMemo(() => layoutHistory(view.history), [view.history])
  const width = Math.max(24, ...rows.map(row => row.width))
  const selected = view.history.find(entry => entry.hash === view.selectedCommit)
  const [copiedHash, setCopiedHash] = useState<string | null>(null)
  const copyCommitHash = (hash: string): void => {
    void navigator.clipboard.writeText(hash).then(() => {
      setCopiedHash(hash)
      window.setTimeout(() => {
        setCopiedHash(current => (current === hash ? null : current))
      }, 1400)
    }).catch(() => undefined)
  }
  return <section className={css.history} data-git-history aria-label={t('git.history.title')}>
    <div className={css.sectionHeader}>
      <span className={css.sectionTitle}>{t('git.history.title')}</span>
      <span className={css.sectionCount}>{view.history.length}</span>
    </div>
    {view.historyError !== null && <div className={css.historyError} role="alert">
      {t('git.notice.failed', { message: view.historyError })}
      <button className={css.historyMore} onClick={() => { load(view.historyOffset) }} disabled={view.historyBusy}>{t('reload')}</button>
    </div>}
    {!view.historyLoaded && <p className={css.clean}>{t('loading')}</p>}
    {view.historyLoaded && rows.length === 0 && view.historyError === null && <p className={css.clean}>{t('git.history.empty')}</p>}
    {view.selectedCommit !== null && <div className={css.commitDetails} data-git-commit-details>
      <div className={css.detailHeader}>
        <span className={css.detailHashGroup}>
          <code title={view.selectedCommit}>{view.selectedCommit.slice(0, 12)}</code>
          <button
            type="button"
            className={css.copyHash}
            data-copied={copiedHash === view.selectedCommit || undefined}
            aria-label={view.selectedCommit}
            title={view.selectedCommit}
            onClick={() => { if (view.selectedCommit !== null) copyCommitHash(view.selectedCommit) }}
          >
            {copiedHash === view.selectedCommit ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
          </button>
        </span>
        <button type="button" className={css.tool} aria-label={t('git.history.close')} onClick={close}><IconCloseOutline16 /></button>
      </div>
      {selected !== undefined && <p className={css.detailMeta}>{selected.author} · {selected.date}</p>}
      {view.commitDetailsBusy && <p role="status">{t('loading')}</p>}
      {view.commitDetailsError !== null && <div role="alert">{t('git.notice.failed', { message: view.commitDetailsError })}
        <button className={css.historyMore} onClick={() => { if (view.selectedCommit !== null) select(view.selectedCommit) }}>{t('reload')}</button>
      </div>}
      {view.commitDetails !== null && <>
        <pre className={css.detailMessage}>{view.commitDetails.message}</pre>
        <p className={css.detailMeta}>{t('git.history.files', { count: view.commitDetails.files.length })}</p>
        <ul className={css.commitFiles}>{view.commitDetails.files.map(file => (
          <li key={file.path}><code>{file.status}</code><span>{file.path}</span></li>
        ))}</ul>
        {view.commitDetails.truncated && <p>{t('truncated')}</p>}
      </>}
    </div>}
    <div className={css.graphScroll}>
      <div className={css.graph} style={{ minWidth: width + 150 }}>
        {rows.map(({ commit, lane, paths }) => <Tooltip key={commit.hash} side="bottom"
          label={`${commit.subject}\n${commit.hash}\n${commit.author} <${commit.email}>\n${commit.date}\n${commit.refs.join(', ')}`}>
          <button type="button" className={css.commitRow} data-git-node={commit.hash}
            aria-pressed={view.selectedCommit === commit.hash} onClick={() => { select(commit.hash) }}>
            <svg width={width} height={54} className={css.graphLines} aria-hidden="true">
              {paths.map((path, index) => <path key={index} d={path.d} data-lane={path.lane % 4} />)}
              <circle cx={12 + lane * 16} cy={27} r={5} data-lane={lane % 4} />
              {view.selectedCommit === commit.hash && <circle cx={12 + lane * 16} cy={27} r={9} className={css.nodeRing} />}
            </svg>
            <span className={css.commitText}>
              <span className={css.commitSubject}>{commit.subject}</span>
              <span className={css.commitMeta}>{commit.hash.slice(0, 8)} · {commit.author}</span>
              {commit.refs.length > 0 && <span className={css.commitRefs}>{commit.refs.join(' · ')}</span>}
            </span>
          </button>
        </Tooltip>)}
      </div>
    </div>
    {view.historyBusy && <p className={css.clean} role="status">{t('loading')}</p>}
    {view.historyNext !== undefined && <button type="button" className={css.historyMore} data-git-history-more
      disabled={view.historyBusy} onClick={() => { if (view.historyNext !== undefined) load(view.historyNext) }}>{t('git.history.more')}</button>}
  </section>
}
