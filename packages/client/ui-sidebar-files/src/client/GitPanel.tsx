/**
 * The Git Tree (Source Control) panel: a VS Code-style source-control view over
 * the session's workspace.
 *
 * The header names the branch and its standing against the upstream, with pull,
 * push, and refresh. A message box commits the staged changes. Below, the
 * changed paths split into Staged Changes and Changes, each with a stage /
 * unstage-all control and per-row stage, unstage, or discard; clicking a row
 * opens its diff below the bounded changes lists. Discard asks for confirmation in
 * place. Every asynchronous act goes through the injected face; the panel only
 * decides what to draw and what a gesture means.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconBranchOutline16, IconCheckOutline16, IconCloseOutline16, IconDownloadOutline16,
  IconPlusOutline16, IconRefreshOutline16, IconRightUpOutline16, IconTrashOutline16, Tooltip,
} from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore, TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { WorkspaceGitDiff, WorkspaceGitEntry } from '@eddym06/traceagent-api-workspace-git/types'
import { GIT_LABEL, GIT_LETTER } from './FilesBody.tsx'
import { MaterialFileIcon } from './material-file-icon.tsx'
import type { GitInjected } from './git-face.ts'
import type { createGitStore } from './git-store.ts'
import css from './GitPanel.module.css'
import { GitHistory } from './GitHistory.tsx'
import { SafetyCopies } from './SafetyCopies.tsx'

/** The panel's composed props: the tab it draws, its store, its face, and its copy. */
export type GitPanelProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsStore<ReturnType<typeof createGitStore>>
  & GitInjected
  & PropsLocale<'sidebarFiles'>

/** An entry is staged when its index column is neither clean nor untracked. */
export function isStaged(entry: WorkspaceGitEntry): boolean {
  return entry.index !== ' ' && entry.index !== '?'
}

/** An entry has worktree work when its worktree column is dirty, untracked included. */
export function isUnstaged(entry: WorkspaceGitEntry): boolean {
  return entry.worktree !== ' ' || entry.kind === 'untracked'
}

/** The final path segment, for the row's name; the rest is shown dimmed beside it. */
export function baseName(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? path : path.slice(at + 1)
}

/** The directory portion of a workspace-relative path, or `''` at the root. */
export function dirName(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

/** One classified line of a unified patch, for the inline diff view. */
export interface DiffLine {
  readonly kind: 'add' | 'del' | 'hunk' | 'meta' | 'context'
  readonly text: string
}

/**
 * Classify a unified patch's lines for display: additions, deletions, hunk
 * headers, the file-header prologue, and context.
 * @param patch - the unified diff body.
 * @returns one classified line per patch line, trailing blank line dropped.
 */
export function diffLines(patch: string): DiffLine[] {
  const lines = patch.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((text): DiffLine => {
    if (text.startsWith('@@')) return { kind: 'hunk', text }
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('diff ') || text.startsWith('index ')) return { kind: 'meta', text }
    if (text.startsWith('+')) return { kind: 'add', text }
    if (text.startsWith('-')) return { kind: 'del', text }
    return { kind: 'context', text }
  })
}

/** The inline diff for the selected file: loading, the patch, or why there is none. */
function DiffView({ diff, busy, t }: { diff: WorkspaceGitDiff | null; busy: boolean; t: TranslateNS<'sidebarFiles'> }): ReactNode {
  if (busy) return <div className={css.diff} data-git-diff="loading">{t('loading')}</div>
  if (diff === null) return <div className={css.diff} data-git-diff="failed">{t('git.diff.failed')}</div>
  if (diff.kind === 'binary') return <div className={css.diff} data-git-diff="binary">{t('git.diff.binary')}</div>
  if (diff.patch === '') return <div className={css.diff} data-git-diff="empty">{t('git.diff.empty')}</div>
  return (
    <pre className={css.diff} data-git-diff="text">
      {diffLines(diff.patch).map((line, index) => (
        <span key={index} className={css.diffLine} data-diff-line={line.kind}>{line.text}</span>
      ))}
      {diff.truncated && <span className={css.diffLine} data-diff-line="meta">{t('truncated')}</span>}
    </pre>
  )
}

/** A small icon action with a tooltip. */
function Action(
  { label, icon, run, disabled, mark }: { label: string; icon: ReactNode; run: () => void; disabled: boolean; mark: string },
): ReactNode {
  return (
    <Tooltip label={label} side="bottom">
      <button type="button" className={css.rowAction} aria-label={label} disabled={disabled} data-git-action={mark} onClick={run}>
        {icon}
      </button>
    </Tooltip>
  )
}

/** One changed-file row: icon, name, dimmed directory, its actions, and its status letter. */
function GitRow({ entry, t, selected, onSelect, primary, discard, confirming, onConfirm, onCancel, disabled, diffContent }: {
  entry: WorkspaceGitEntry
  t: TranslateNS<'sidebarFiles'>
  selected: boolean
  onSelect: () => void
  primary: { label: string; icon: ReactNode; run: () => void }
  discard: (() => void) | undefined
  confirming: boolean
  onConfirm: () => void
  onCancel: () => void
  disabled: boolean
  diffContent: ReactNode
}): ReactNode {
  const dir = dirName(entry.path)
  return (
    <li
      className={css.item}
      data-git-entry
      data-git-path={entry.path}
      data-git-kind={entry.kind}
      data-git-selected={selected || undefined}
      data-git-confirming={confirming || undefined}
    >
      <div className={css.rowLine}>
        <button type="button" className={css.row} aria-expanded={selected} onClick={onSelect}>
          <MaterialFileIcon name={baseName(entry.path)} size={16} className={css.icon} />
          <span className={css.name}>{baseName(entry.path)}</span>
          {dir !== '' && <span className={css.dir}>{dir}</span>}
        </button>
        <span className={css.rowActions}>
          {confirming
            ? (
              <>
                <Action label={t('git.action.discardConfirm')} icon={<IconCheckOutline16 />} run={onConfirm} disabled={disabled} mark="discard-confirm" />
                <Action label={t('git.action.discardCancel')} icon={<IconCloseOutline16 />} run={onCancel} disabled={disabled} mark="discard-cancel" />
              </>
            )
            : (
              <>
                {discard !== undefined && <Action label={t('git.action.discard')} icon={<IconTrashOutline16 />} run={discard} disabled={disabled} mark="discard" />}
                <Action label={primary.label} icon={primary.icon} run={primary.run} disabled={disabled} mark="primary" />
              </>
            )}
          <span className={css.mark} data-git-kind={entry.kind} title={t(GIT_LABEL[entry.kind])} aria-label={t(GIT_LABEL[entry.kind])}>
            {GIT_LETTER[entry.kind]}
          </span>
        </span>
      </div>
      {selected && diffContent}
    </li>
  )
}

/** The Source Control panel body. */
export function GitPanel({
  useTabInfo, sessionId, useSessions, useStore, actions, start, refresh, apply, commit, sync, loadDiff, loadHistory, loadCommitDetails,
  listBackups, restoreBackup, t,
}: GitPanelProps): ReactNode {
  const { tab } = useTabInfo()
  const { signal } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const state = useStore(store => store.byTab[tab.id])

  useEffect(() => {
    if (state !== undefined || cwd === undefined || signal.aborted) return
    start(tab.id, signal)
  }, [state, cwd, tab.id, signal, start])

  const staged = useMemo(() => (state?.entries ?? []).filter(isStaged), [state?.entries])
  const unstaged = useMemo(() => (state?.entries ?? []).filter(isUnstaged), [state?.entries])

  if (cwd === undefined) {
    return (
      <div className={css.status} data-git-state="no-workspace">
        <p className={css.statusLine}>{t('noWorkspace')}</p>
      </div>
    )
  }
  if (state === undefined) return null
  if (!state.loaded) {
    return <div className={css.status} data-git-state="loading"><p className={css.statusLine}>{t('loading')}</p></div>
  }
  if (!state.available) {
    if (state.notice?.kind === 'error') return <div className={css.status} data-git-state="failed">
      <p role="alert">{t(state.notice.key as Parameters<typeof t>[0], state.notice.params)}</p>
      <button className={css.historyMore} onClick={() => { refresh(tab.id, signal) }}>{t('reload')}</button>
    </div>
    return <div className={css.status} data-git-state="unavailable"><p className={css.statusLine}>{t('git.unavailable')}</p></div>
  }

  const view = state
  const onSelect = (path: string): void => {
    if (view.selected === path) { actions.select(tab.id, null); return }
    actions.select(tab.id, path)
    loadDiff(tab.id, path, signal)
  }
  const diffNode = <DiffView diff={view.diff} busy={view.diffBusy} t={t} />
  type RowPrimary = { label: string; icon: ReactNode; run: () => void }
  const renderRow = (entry: WorkspaceGitEntry, primary: RowPrimary, discardable: boolean): ReactNode => (
    <GitRow
      key={entry.path}
      entry={entry}
      t={t}
      selected={view.selected === entry.path}
      onSelect={() => { onSelect(entry.path) }}
      primary={primary}
      discard={discardable ? () => { actions.confirmDiscard(tab.id, entry.path) } : undefined}
      confirming={view.confirmingDiscard === entry.path}
      onConfirm={() => { actions.confirmDiscard(tab.id, null); apply(tab.id, 'discard', [entry.path], signal) }}
      onCancel={() => { actions.confirmDiscard(tab.id, null) }}
      disabled={view.busy}
      diffContent={null}
    />
  )

  const commitReady = view.message.trim() !== '' && staged.length > 0 && !view.busy
  const branchName = view.branch?.name ?? t('git.branch.detached')

  return (
    <div className={css.root} data-git-state="ready">
      <div className={css.header}>
        <span className={css.branch} title={view.branch?.upstream ?? branchName}>
          <IconBranchOutline16 className={css.branchIcon} />
          <span className={css.branchName}>{branchName}</span>
          {view.branch !== null && view.branch.behind > 0 && (
            <span className={css.count} data-git-count="behind">{view.branch.behind}<IconDownloadOutline16 /></span>
          )}
          {view.branch !== null && view.branch.ahead > 0 && (
            <span className={css.count} data-git-count="ahead">{view.branch.ahead}<IconRightUpOutline16 /></span>
          )}
        </span>
        <span className={css.headerActions}>
          <HeaderButton label={t('git.action.pull')} onClick={() => { sync(tab.id, 'pull', signal) }} disabled={view.busy} icon={<IconDownloadOutline16 />} />
          <HeaderButton label={t('git.action.push')} onClick={() => { sync(tab.id, 'push', signal) }} disabled={view.busy} icon={<IconRightUpOutline16 />} />
          <HeaderButton label={t('reload')} onClick={() => { refresh(tab.id, signal) }} disabled={view.busy} icon={<IconRefreshOutline16 />} />
        </span>
      </div>

      {view.notice !== null && (
        <div className={css.notice} data-git-notice={view.notice.kind} role="status">
          {t(view.notice.key as Parameters<typeof t>[0], view.notice.params)}
        </div>
      )}

      <div className={css.commitBox}>
        <textarea
          className={css.message}
          placeholder={t('git.commit.placeholder')}
          aria-label={t('git.commit.placeholder')}
          value={view.message}
          disabled={view.busy}
          rows={2}
          onChange={(event) => { actions.setMessage(tab.id, event.currentTarget.value) }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && commitReady) {
              event.preventDefault()
              commit(tab.id, view.message, signal)
            }
          }}
        />
        <div className={css.changeCounter} data-git-change-count>
          <span>{t('git.changes.count', { count: `${view.entries.length}${view.truncated ? '+' : ''}` })}</span>
          <span>{t('git.changes.staged', { count: staged.length })}</span>
        </div>
        <button type="button" className={css.commit} data-git-commit disabled={!commitReady} onClick={() => { commit(tab.id, view.message, signal) }}>
          <IconCheckOutline16 />
          {t('git.commit.button')}
        </button>
      </div>

      <div className={css.body}>
        <div hidden={view.changesCollapsed} data-git-changes-body>
          {staged.length === 0 && unstaged.length === 0 && (
            <p className={css.clean} data-git-row="clean">{t('git.clean')}</p>
          )}
          {staged.length > 0 && (
            <Section
              title={t('git.section.staged')}
              count={staged.length}
              action={{ label: t('git.action.unstageAll'), icon: <IconCloseOutline16 />, run: () => { apply(tab.id, 'unstage', staged.map(entry => entry.path), signal) } }}
              busy={view.busy}
              data="staged"
            >
              {staged.map(entry => renderRow(entry, { label: t('git.action.unstage'), icon: <IconCloseOutline16 />, run: () => { apply(tab.id, 'unstage', [entry.path], signal) } }, false))}
            </Section>
          )}
          {unstaged.length > 0 && (
            <Section
              title={t('git.section.changes')}
              count={unstaged.length}
              action={{ label: t('git.action.stageAll'), icon: <IconPlusOutline16 />, run: () => { apply(tab.id, 'stage', unstaged.map(entry => entry.path), signal) } }}
              busy={view.busy}
              data="changes"
            >
              {unstaged.map(entry => renderRow(entry, { label: t('git.action.stage'), icon: <IconPlusOutline16 />, run: () => { apply(tab.id, 'stage', [entry.path], signal) } }, true))}
            </Section>
          )}
          {view.truncated && <p className={css.clean} data-git-row="truncated">{t('truncated')}</p>}
          {view.selected !== null && <div data-git-selected-diff><div className={css.detailMeta}>{view.selected}</div>{diffNode}</div>}
        </div>
        <button type="button" className={css.fold} data-git-changes-toggle aria-expanded={!view.changesCollapsed}
          onClick={() => { actions.collapseChanges(tab.id, !view.changesCollapsed) }}>
          <span className={css.foldArrow} data-collapsed={view.changesCollapsed}>{'⌄'}</span>
          {t(view.changesCollapsed ? 'git.changes.expand' : 'git.changes.collapse')}
          <span className={css.sectionCount}>{view.entries.length}</span>
        </button>
        <GitHistory view={view} t={t} select={(hash) => { loadCommitDetails(tab.id, hash, signal) }}
          close={() => { actions.selectCommit(tab.id, null) }} load={(offset) => { loadHistory(tab.id, offset, signal) }} />
        <SafetyCopies t={t} list={() => listBackups(signal)} restore={ref => restoreBackup(ref, signal)} />
      </div>
    </div>
  )
}

/** A header icon button with a tooltip. */
function HeaderButton(
  { label, onClick, disabled, icon }: { label: string; onClick: () => void; disabled: boolean; icon: ReactNode },
): ReactNode {
  return (
    <Tooltip label={label} side="bottom">
      <button type="button" className={css.tool} aria-label={label} disabled={disabled} onClick={onClick}>
        {icon}
      </button>
    </Tooltip>
  )
}

/** A titled, counted section with a section-level action and its rows. */
function Section({ title, count, action, busy, data, children }: {
  title: string
  count: number
  action: { label: string; icon: ReactNode; run: () => void }
  busy: boolean
  data: string
  children: ReactNode[]
}): ReactNode {
  const [scrollTop, setScrollTop] = useState(0)
  const rowHeight = 38
  const start = Math.min(Math.max(0, count - 8), Math.max(0, Math.floor(scrollTop / rowHeight) - 2))
  const end = Math.min(count, start + 12)
  return (
    <section className={css.section} data-git-section={data}>
      <div className={css.sectionHeader}>
        <span className={css.sectionTitle}>{title}</span>
        <span className={css.sectionCount}>{count}</span>
        <Tooltip label={action.label} side="bottom">
          <button type="button" className={css.sectionAction} aria-label={action.label} disabled={busy} data-git-section-action onClick={action.run}>
            {action.icon}
          </button>
        </Tooltip>
      </div>
      <div className={css.changeScroll} data-git-change-scroll tabIndex={0} aria-label={title}
        onScroll={(event) => { setScrollTop(event.currentTarget.scrollTop) }}>
        <ul className={css.level}>
          {start > 0 && <li aria-hidden="true" style={{ height: start * rowHeight }} />}
          {children.slice(start, end)}
          {end < count && <li aria-hidden="true" style={{ height: (count - end) * rowHeight }} />}
        </ul>
      </div>
    </section>
  )
}
