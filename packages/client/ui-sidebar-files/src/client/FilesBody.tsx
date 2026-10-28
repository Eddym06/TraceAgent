/**
 * The file tree's body: the session's workspace root, listed one level at a time.
 *
 * Everything the tree keeps lives in its store, keyed by tab; everything it asks
 * for goes through its injected face. The component itself only decides what to
 * draw for each absolute path and what a click means: a directory toggles, a
 * file opens through the owner's `tabActions` for a `file:` viewer to claim, and
 * anything else is shown but refuses to open. A changed file's status badge is
 * its own button: it opens that file's diff at the bottom of the pane without
 * opening the file, and closes the panel when clicked again. The header row is
 * the text preview's: the root's path, directories greyed and the last segment
 * in full ink, then the one control at its end, reload, which drops every listed
 * level and asks again for the expanded ones.
 *
 * ## Why the tree is flattened and windowed
 *
 * A large repository can expand to thousands of rows. Rendering them all as
 * nested lists made every Git refresh or agent-write pulse re-walk and repaint
 * the whole tree, which is the lag a big workspace showed. So the visible tree
 * is reduced once to a flat array of rows ({@link flattenTree}), and only the
 * slice inside the scroll viewport is mounted ({@link windowRange}); each row is
 * absolutely positioned at its index, and the container carries the full height
 * so the scrollbar stays honest. The per-level ordering is cached by the
 * listing's identity, and the folders that hold a change are precomputed once
 * ({@link changedAncestorSet}) so a folder's dot is an O(1) lookup rather than a
 * scan of every changed path. Each row is memoized, so a pulse or a status
 * refresh repaints only the rows whose own state changed.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import clsx from 'clsx'
import type { RemoteFailure } from '@eddym06/traceagent-api-remotes/client'
import type { PropsLocale, PropsRuntime, PropsStore, TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import { ChangeCounts, IconCloseOutline16, IconRefreshOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { fileAddressFor, pathPartsOf } from '@eddym06/traceagent-util-workspace-path'
import type { WorkspaceDirectoryEntry } from '@eddym06/traceagent-api-workspace-files/types'
import type { WorkspaceGitStatusKind } from '@eddym06/traceagent-api-workspace-git/types'
import { DiffView } from './DiffView.tsx'
import { MaterialFileIcon } from './material-file-icon.tsx'
import { childPath, workspaceRelative } from './face.ts'
import type { ChangeLineCounts, FilesInjected } from './face.ts'
import type { SidebarFilesKey } from './locales.ts'
import type { FilesTabState, GitOverlay, createFilesStore } from './store.ts'
import css from './FilesBody.module.css'

/** The body's composed props: the tab it draws, its store, its face, and its copy. */
export type FilesBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsStore<ReturnType<typeof createFilesStore>>
  & FilesInjected
  & PropsLocale<'sidebarFiles'>

/** One row's fixed height in pixels; the windowing math and the layout share it. */
const ROW_HEIGHT = 28
/** Each nesting level's extra left inset, added to a row's base padding. */
const INDENT_STEP = 16
/** A row's base left padding at depth zero. */
const BASE_PADDING = 10
/** The viewport's top and bottom breathing room, and each row's side inset. */
const EDGE = 6
/** Rows kept mounted beyond each end of the viewport, so a fast scroll stays filled. */
const OVERSCAN = 8

/** Natural, case-insensitive name order, so `file2` precedes `file10`. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Order one level's entries for display: directories first, then everything
 * else, each group by name. The endpoint's order is a listing fact; this is the
 * reader's.
 * @param entries - the listing as the endpoint returned it.
 * @returns a new array, directories first, then by name within each group.
 */
export function orderEntries(entries: readonly WorkspaceDirectoryEntry[]): WorkspaceDirectoryEntry[] {
  return [...entries].sort((left, right) => {
    const group = Number(right.type === 'directory') - Number(left.type === 'directory')
    return group !== 0 ? group : byName.compare(left.name, right.name)
  })
}

/**
 * A listing's ordered form, cached by the listing's identity.
 *
 * A level keeps the same `entries` array reference until it is listed again, so
 * ordering it once per listing means a repaint driven by an unrelated change
 * (a pulse, a Git refresh) never re-sorts a level it did not touch.
 */
const orderCache = new WeakMap<readonly WorkspaceDirectoryEntry[], WorkspaceDirectoryEntry[]>()

/** {@link orderEntries}, memoized by the listing array's identity. */
function orderEntriesCached(entries: readonly WorkspaceDirectoryEntry[]): WorkspaceDirectoryEntry[] {
  const hit = orderCache.get(entries)
  if (hit !== undefined) return hit
  const sorted = orderEntries(entries)
  orderCache.set(entries, sorted)
  return sorted
}

/** One flattened tree row: a listed entry, or a note standing in for a level's state. */
export type FlatRow =
  | {
    readonly kind: 'entry'
    readonly key: string
    readonly depth: number
    readonly parent: string
    readonly path: string
    readonly entry: WorkspaceDirectoryEntry
    readonly expanded: boolean
  }
  | { readonly kind: 'note'; readonly key: string; readonly depth: number; readonly path: string; readonly note: 'loading' | 'empty' | 'truncated' }
  | { readonly kind: 'note'; readonly key: string; readonly depth: number; readonly path: string; readonly note: 'failed'; readonly failure: RemoteFailure }

/**
 * Reduce the expanded tree to the flat, ordered rows it draws.
 *
 * The walk starts at the root's children (the root itself is the header, not a
 * row) and descends into every expanded directory in display order. A level
 * that has not settled contributes one note row — loading, failed, or, once
 * ready, empty and truncated markers around its entries — so the reader always
 * sees what a directory is doing.
 * @param state - the tab's tree.
 * @returns the rows to draw, top to bottom.
 */
export function flattenTree(state: FilesTabState): FlatRow[] {
  const rows: FlatRow[] = []
  const expanded = new Set(state.expanded)
  const walk = (dir: string, depth: number): void => {
    const level = state.levels[dir]
    if (level === undefined || level.kind === 'loading') {
      rows.push({ kind: 'note', key: `${dir}\u0000loading`, depth, path: dir, note: 'loading' })
      return
    }
    if (level.kind === 'failed') {
      rows.push({ kind: 'note', key: `${dir}\u0000failed`, depth, path: dir, note: 'failed', failure: level.failure })
      return
    }
    const entries = orderEntriesCached(level.level.entries)
    if (entries.length === 0) rows.push({ kind: 'note', key: `${dir}\u0000empty`, depth, path: dir, note: 'empty' })
    for (const entry of entries) {
      const path = childPath(dir, entry.name)
      const isExpanded = entry.type === 'directory' && expanded.has(path)
      rows.push({ kind: 'entry', key: path, depth, parent: dir, path, entry, expanded: isExpanded })
      if (isExpanded) walk(path, depth + 1)
    }
    if (level.level.truncated) rows.push({ kind: 'note', key: `${dir}\u0000truncated`, depth, path: dir, note: 'truncated' })
  }
  walk(state.root, 0)
  return rows
}

/**
 * Every directory that holds at least one changed path, workspace-relative.
 *
 * Built once per status, so a folder's "changes inside" dot is a set membership
 * test rather than a scan of every changed path for every folder on screen. The
 * root (`''`) is included whenever anything changed.
 * @param byPath - change category by workspace-relative path.
 * @returns the set of directories that contain a change.
 */
export function changedAncestorSet(byPath: Readonly<Record<string, unknown>>): Set<string> {
  const set = new Set<string>()
  let any = false
  for (const key of Object.keys(byPath)) {
    any = true
    let at = key.lastIndexOf('/')
    while (at > 0) {
      const dir = key.slice(0, at)
      if (set.has(dir)) break
      set.add(dir)
      at = dir.lastIndexOf('/')
    }
  }
  if (any) set.add('')
  return set
}

/**
 * The slice of rows to mount for a given scroll position.
 *
 * A viewport of unknown height (before the first measure, or a non-layout host
 * such as a test renderer) draws every row, so nothing depends on measurement
 * having happened; a measured viewport draws only what it shows, plus overscan.
 * @param scrollTop - the scroller's current offset.
 * @param viewportHeight - the scroller's visible height, or `0` when unmeasured.
 * @param rowHeight - one row's height.
 * @param count - the total row count.
 * @param overscan - rows to keep beyond each edge.
 * @returns the half-open `[start, end)` index range to render.
 */
export function windowRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  count: number,
  overscan: number,
): { start: number; end: number } {
  if (viewportHeight <= 0 || count === 0) return { start: 0, end: count }
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
  const end = Math.min(count, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan)
  return { start, end }
}

/**
 * Say why a directory could not be listed, in terms of the directory.
 * @param t - namespace-bound translate.
 * @param failure - the settled Remote failure.
 * @returns the line to show under the directory.
 */
export function failureLine(t: TranslateNS<'sidebarFiles'>, failure: RemoteFailure): string {
  switch (failure.code) {
    case 'workspace-file/not-found': return t('error.notFound')
    case 'workspace-file/outside-workspace': return t('error.outsideWorkspace')
    case 'workspace-file/not-directory': return t('error.notDirectory')
    // Carrier and unclassified host failures reach the reader as themselves:
    // this tree knows nothing useful to add to a transport-level message.
    default: return t('error.unavailable', { message: failure.message })
  }
}

/* jscpd:ignore-start -- the header row is the document preview's (ui-sidebar-documentpreview
   TextPreview `usePathClipped`), copied because a plugin bundle shares runtime code
   only through the platform modules. TODO: once the artifact and slot surfaces
   settle, one copy in ui-primitives could serve every pane header. */
/**
 * Keep the path row's `data-files-path-clipped` current: set while the path's
 * text is wider than its box, so the stylesheet fades the clipped start. Read
 * after each commit that can change the path or mount the header, and whenever
 * either box resizes; written to the DOM directly because it changes only how
 * the stylesheet fades what is already rendered.
 */
function usePathClipped(
  box: RefObject<HTMLDivElement | null>,
  text: RefObject<HTMLSpanElement | null>,
  path: string | undefined,
): void {
  useLayoutEffect(() => {
    const outer = box.current
    const inner = text.current
    if (outer === null || inner === null) return undefined
    const apply = (): void => {
      if (inner.offsetWidth > outer.clientWidth) outer.dataset.filesPathClipped = ''
      else delete outer.dataset.filesPathClipped
    }
    apply()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(apply)
    observer?.observe(outer)
    observer?.observe(inner)
    return () => { observer?.disconnect() }
  }, [box, text, path])
}
/* jscpd:ignore-end */

/** The single-letter badge VS Code-style trees show for each change category. */
export const GIT_LETTER: Readonly<Record<WorkspaceGitStatusKind, string>> = {
  added: 'A', modified: 'M', deleted: 'D', untracked: 'U', renamed: 'R', conflicted: '!',
}

/** The locale key describing each change category, for the row's tooltip. */
export const GIT_LABEL: Readonly<Record<WorkspaceGitStatusKind, SidebarFilesKey>> = {
  added: 'git.added', modified: 'git.modified', deleted: 'git.deleted',
  untracked: 'git.untracked', renamed: 'git.renamed', conflicted: 'git.conflicted',
}

/** The change category recorded for one workspace-relative path, if any. */
function gitKindOf(git: GitOverlay, rel: string): WorkspaceGitStatusKind | undefined {
  return git.available ? git.byPath[rel] : undefined
}

/** One deleted path the body draws under the tree, with the counts its source measured. */
export interface DeletedRow {
  /** Workspace-relative, `/`-joined path that no longer exists on disk. */
  readonly path: string
  /** The name the row shows, taken from the path's last segment. */
  readonly name: string
  /** Measured line counts, when the source reports them. */
  readonly counts?: ChangeLineCounts
}

/**
 * The deleted paths a listing cannot report.
 *
 * A file a turn removed is absent from every directory listing, so the tree
 * never draws it: its row comes from the overlay instead. The body appends them
 * under the tree, in path order, so a turn that deletes a file and the undo that
 * brings it back each read as one list.
 * @param git - the tab's change overlay.
 * @returns one row per deleted path, empty when the source reported none.
 */
export function deletedRows(git: GitOverlay): readonly DeletedRow[] {
  if (!git.available) return []
  return Object.entries(git.byPath)
    .filter(([, kind]) => kind === 'deleted')
    .map(([path]) => {
      const counts = git.counts[path]
      return {
        path,
        name: path.slice(path.lastIndexOf('/') + 1),
        ...counts === undefined ? {} : { counts },
      }
    })
    .sort((left, right) => left.path.localeCompare(right.path, 'en'))
}

/**
 * The accessible sentence for one added count, in this namespace's copy.
 * @param t - namespace-bound translate.
 * @returns the sentence `ChangeCounts` speaks for an added count.
 */
const describeAdded = (t: TranslateNS<'sidebarFiles'>) => (count: number): string => t('git.count.added', { count })

/**
 * The accessible sentence for one removed count, in this namespace's copy.
 * @param t - namespace-bound translate.
 * @returns the sentence `ChangeCounts` speaks for a removed count.
 */
const describeRemoved = (t: TranslateNS<'sidebarFiles'>) => (count: number): string => t('git.count.removed', { count })

/**
 * The right-aligned change badge for a row, or nothing when the path is clean.
 *
 * A file badge is the diff control: it toggles the inline panel without opening
 * the file. Directory badges stay inert because a directory has no diff.
 * @param props - the change category, translate, workspace-relative path, and
 * the file-only diff state and gesture.
 * @returns the badge, or `null` for a clean path.
 */
function GitMark({ kind, t, path, active = false, onDiff }: {
  kind: WorkspaceGitStatusKind | undefined
  t: TranslateNS<'sidebarFiles'>
  path: string
  active?: boolean
  onDiff?: () => void
}): ReactNode {
  if (kind === undefined) return null
  if (onDiff !== undefined) {
    const label = t(active ? 'git.diff.hideFor' : 'git.diff.showFor', { path })
    return (
      <button
        type="button"
        className={clsx(css.gitMark, css.gitMarkButton)}
        data-files-git={kind}
        data-files-diff-toggle
        aria-label={label}
        title={label}
        aria-pressed={active}
        onClick={onDiff}
      >
        {GIT_LETTER[kind]}
      </button>
    )
  }
  return (
    <span className={css.gitMark} data-files-git={kind} title={t(GIT_LABEL[kind])} aria-label={t(GIT_LABEL[kind])}>
      {GIT_LETTER[kind]}
    </span>
  )
}

/** What one flat row needs to draw itself, over and above the row record. */
interface RowProps {
  readonly row: FlatRow
  /** The row's absolute offset in the viewport, in pixels. */
  readonly top: number
  /** This row's workspace-relative path, or `''` for a note row. */
  readonly relativePath: string
  /** The change category of this row's own path, if any. */
  readonly gitKind: WorkspaceGitStatusKind | undefined
  /** The measured line counts of this row's own change, when the source measured them. */
  readonly counts: ChangeLineCounts | undefined
  /** For a collapsed directory: whether it hides a changed path. */
  readonly inside: boolean
  /** The latest pulse tick observed for this path, re-keying the ring. */
  readonly pulse: number | undefined
  /** Whether this row's diff is the one open at the bottom of the pane. */
  readonly diffActive: boolean
  readonly t: TranslateNS<'sidebarFiles'>
  readonly onToggle: (path: string) => void
  readonly onOpen: (path: string) => void
  readonly onDiff: (path: string) => void
}

/** One flat row, memoized so an unrelated repaint leaves it untouched. */
const Row = memo(function Row({
  row, top, relativePath, gitKind, counts, inside, pulse, diffActive, t, onToggle, onOpen, onDiff,
}: RowProps): ReactNode {
  const frame = { position: 'absolute' as const, top, left: EDGE, right: EDGE, height: ROW_HEIGHT }
  const indent = { paddingLeft: BASE_PADDING + row.depth * INDENT_STEP }
  // A new pulse tick re-keys the ring, so the animation replays on each fresh edit.
  const ring = pulse === undefined ? null : <span key={pulse} className={css.pulseRing} aria-hidden />
  if (row.kind === 'note') {
    return (
      <div
        className={css.note}
        data-files-row={row.note}
        data-files-code={row.note === 'failed' ? row.failure.code : undefined}
        style={{ ...frame, ...indent }}
        role="none"
      >
        {row.note === 'loading'
          ? t('loading')
          : row.note === 'failed'
            ? failureLine(t, row.failure)
            : row.note === 'empty'
              ? t('empty')
              : t('truncated')}
      </div>
    )
  }
  const { entry, path, depth, expanded } = row
  if (entry.type === 'directory') {
    const marked = gitKind !== undefined || inside
    return (
      <div className={css.item} data-files-entry="directory" data-files-path={path} role="treeitem" aria-level={depth + 1} aria-expanded={expanded} style={frame}>
        <button
          type="button"
          className={clsx(css.row, marked && css.gitDirty)}
          style={indent}
          aria-expanded={expanded}
          data-files-git-dir={marked ? (gitKind ?? 'inside') : undefined}
          onClick={() => { onToggle(path) }}
        >
          {ring}
          <MaterialFileIcon name={entry.name} directory open={expanded} size={16} className={css.icon} />
          <span className={css.name}>{entry.name}</span>
          {inside && gitKind === undefined && <span className={css.gitDot} data-files-git="inside" aria-hidden />}
          <GitMark kind={gitKind} t={t} path={relativePath} />
        </button>
      </div>
    )
  }
  if (entry.type === 'file') {
    return (
      <div className={css.item} data-files-entry="file" data-files-path={path} role="treeitem" aria-level={depth + 1} style={frame}>
        <div className={clsx(css.row, css.fileRow, gitKind !== undefined && css.gitDirty)} style={indent} data-files-git={gitKind}>
          {ring}
          <button type="button" className={css.fileOpen} data-files-open onClick={() => { onOpen(path) }}>
            <MaterialFileIcon name={entry.name} size={16} className={css.fileIcon} />
            <span className={css.name}>{entry.name}</span>
          </button>
          <ChangeCounts
            added={counts?.added}
            removed={counts?.removed}
            className={css.counts}
            describeAdded={describeAdded(t)}
            describeRemoved={describeRemoved(t)}
          />
          <GitMark
            kind={gitKind}
            t={t}
            path={relativePath}
            active={diffActive}
            onDiff={() => { onDiff(path) }}
          />
        </div>
      </div>
    )
  }
  return (
    <div className={css.item} data-files-entry="other" data-files-path={path} role="treeitem" aria-level={depth + 1} style={frame}>
      <span className={clsx(css.row, css.other)} style={indent} aria-disabled="true" title={t('entry.other')}>
        <span className={css.name}>{entry.name}</span>
      </span>
    </div>
  )
})

/** The file tree's body: the workspace root and whatever the reader has opened under it. */
export function FilesBody({
  useTabInfo, sessionId, useSessions, useStore, actions, start, load, toggle, refreshGit, loadDiff, t,
}: FilesBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const { signal, actions: tabActions } = tab
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const state = useStore(store => store.byTab[tab.id])

  // The scroller measures itself, so only the rows in view are mounted; an
  // unmeasured height (a test renderer) draws every row. A callback ref binds
  // the measurement to the scroller's mount — the body appears only once the
  // tree has a root, after this component's first commit — and its observer is
  // constructed during commit, before the header's own layout-effect observer,
  // so the header stays the last ResizeObserver made, which its clip test needs.
  const [metrics, setMetrics] = useState<{ scrollTop: number; height: number }>({ scrollTop: 0, height: 0 })
  const bodyCleanup = useRef<(() => void) | undefined>(undefined)
  const bindBody = useCallback((el: HTMLDivElement | null) => {
    bodyCleanup.current?.()
    bodyCleanup.current = undefined
    if (el === null) return
    const measure = (): void => {
      setMetrics(prev => (prev.scrollTop === el.scrollTop && prev.height === el.clientHeight
        ? prev
        : { scrollTop: el.scrollTop, height: el.clientHeight }))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    bodyCleanup.current = () => {
      observer?.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [])

  const pathRef = useRef<HTMLDivElement>(null)
  const pathTextRef = useRef<HTMLSpanElement>(null)
  usePathClipped(pathRef, pathTextRef, state?.root)

  useEffect(() => {
    // A bucket gone because the record aborted must not be re-seeded by a
    // component that has not unmounted yet.
    if (state !== undefined || cwd === undefined || signal.aborted) return
    start(tab.id, cwd, signal)
  }, [state, cwd, tab.id, signal, start])

  // Callbacks stay stable across pulses and status refreshes by reading the
  // latest tree from a ref, so a memoized row is not invalidated by them.
  const stateRef = useRef(state)
  stateRef.current = state
  const onToggle = useCallback((path: string) => {
    const tree = stateRef.current
    /* v8 ignore next 2 -- a row exists only while the tree does, so this never fires */
    if (tree === undefined) return
    toggle(tab.id, path, tree.levels[path] !== undefined, signal)
  }, [toggle, tab.id, signal])
  const onOpen = useCallback((path: string) => {
    const tree = stateRef.current
    /* v8 ignore next 2 -- a row exists only while the tree does, so this never fires */
    if (tree === undefined) return
    tabActions.openResource(fileAddressFor(sessionId, tree.root, path))
  }, [tabActions, sessionId])
  const onDiff = useCallback((path: string) => {
    const tree = stateRef.current
    /* v8 ignore next 2 -- a row exists only while the tree does, so this never fires */
    if (tree === undefined) return
    const rel = workspaceRelative(tree.root, path)
    if (tree.diff?.path === rel) {
      actions.diffClosed(tab.id)
      return
    }
    loadDiff(tab.id, rel, signal)
  }, [actions, loadDiff, tab.id, signal])

  /** A deleted path is already workspace-relative; the tree computes its own. */
  const onDiffRelative = useCallback((rel: string) => {
    const tree = stateRef.current
    /* v8 ignore next 2 -- a row exists only while the tree does, so this never fires */
    if (tree === undefined) return
    if (tree.diff?.path === rel) {
      actions.diffClosed(tab.id)
      return
    }
    loadDiff(tab.id, rel, signal)
  }, [actions, loadDiff, tab.id, signal])

  const rows = useMemo(
    () => (state === undefined ? [] : flattenTree(state)),
    [state?.root, state?.levels, state?.expanded],
  )
  const changed = useMemo(
    () => changedAncestorSet(state?.git.available === true ? state.git.byPath : {}),
    [state?.git],
  )
  const deleted = useMemo(
    () => (state === undefined ? [] : deletedRows(state.git)),
    [state?.git],
  )
  // Edited files that still exist, in path order; a deleted one has its own list below the tree.
  const edited = useMemo(
    () => (state?.git.available === true
      ? Object.entries(state.git.byPath).filter(([, kind]) => kind !== 'deleted').map(([path]) => path).sort()
      : []),
    [state?.git],
  )

  // Opened from the Review row: land on the first edited file with its whole diff showing.
  const review = tab.navigation.params?.review === true
  const reviewed = useRef(-1)
  const firstEdited = edited[0]
  const revision = tab.navigation.revision
  useEffect(() => {
    if (!review || reviewed.current === revision || firstEdited === undefined || state === undefined) return
    reviewed.current = revision
    if (state.diff?.path !== firstEdited) loadDiff(tab.id, firstEdited, signal)
  }, [review, revision, firstEdited, state === undefined, loadDiff, tab.id, signal])

  if (cwd === undefined) {
    return (
      <div className={css.status} data-files-state="no-workspace">
        <p className={css.statusLine}>{t('noWorkspace')}</p>
      </div>
    )
  }
  if (state === undefined) return null

  // Reload drops every level and asks again for the expanded ones, and re-reads
  // the Git overlay; a collapsed level is fetched again the next time it opens.
  const reload = (): void => {
    actions.reset(tab.id)
    for (const path of state.expanded) load(tab.id, path, signal)
    refreshGit(tab.id, signal)
  }

  const { start: from, end: to } = windowRange(metrics.scrollTop, metrics.height, ROW_HEIGHT, rows.length, OVERSCAN)
  const { directory, name } = pathPartsOf(state.root)
  return (
    <div className={css.root} data-files-state="tree" data-files-root={state.root} data-files-diff-open={state.diff !== null || undefined}>
      {/* jscpd:ignore-start -- the text preview's header row; see `usePathClipped`. */}
      <div className={css.header}>
        <div ref={pathRef} className={css.path} title={state.root} data-files-path>
          <span ref={pathTextRef} className={css.pathText}>
            {directory !== '' && <span className={css.pathDirectory}>{directory}</span>}
            <span className={css.pathName}>{name}</span>
          </span>
        </div>
        <button
          type="button"
          className={css.tool}
          aria-label={t('reload')}
          title={t('reload')}
          data-files-reload
          onClick={reload}
        >
          <IconRefreshOutline16 />
        </button>
      </div>
      {/* jscpd:ignore-end */}
      {edited.length > 0 && (
        <section className={css.changes} data-files-changes aria-label={t('changes.heading')}>
          <h3 className={css.changesTitle}>
            <span>{t('changes.heading')}</span>
            <span>{edited.length}</span>
          </h3>
          <ul className={css.changesList}>
            {edited.map((rel) => {
              const slash = rel.lastIndexOf('/')
              const name = slash < 0 ? rel : rel.slice(slash + 1)
              const dir = slash < 0 ? '' : rel.slice(0, slash)
              const counts = state.git.counts[rel]
              return (
                <li key={rel} data-files-change={rel}>
                  <button
                    type="button"
                    className={css.changeButton}
                    aria-pressed={state.diff?.path === rel}
                    title={rel}
                    onClick={() => { onDiffRelative(rel) }}
                  >
                    <MaterialFileIcon name={name} size={16} className={css.fileIcon} />
                    <span className={css.changeName}>
                      {name}
                      {dir !== '' && <span className={css.changeDir}>{` ${dir}`}</span>}
                    </span>
                    <ChangeCounts
                      added={counts?.added}
                      removed={counts?.removed}
                      className={css.counts}
                      describeAdded={describeAdded(t)}
                      describeRemoved={describeRemoved(t)}
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <div className={css.body} ref={bindBody}>
        <div className={css.viewport} style={{ height: rows.length * ROW_HEIGHT + EDGE * 2 }} role="tree" aria-label={t('type.label')}>
          {rows.slice(from, to).map((row, index) => {
            const absolute = from + index
            const rel = row.kind === 'entry' ? workspaceRelative(state.root, row.path) : ''
            const gitKind = row.kind === 'entry' ? gitKindOf(state.git, rel) : undefined
            const counts = row.kind === 'entry' && row.entry.type === 'file' ? state.git.counts[rel] : undefined
            const inside = row.kind === 'entry' && row.entry.type === 'directory' && !row.expanded && changed.has(rel)
            const pulse = row.kind === 'entry' ? state.pulses[row.path] : undefined
            return (
              <Row
                key={row.key}
                row={row}
                top={EDGE + absolute * ROW_HEIGHT}
                relativePath={rel}
                gitKind={gitKind}
                counts={counts}
                inside={inside}
                pulse={pulse}
                diffActive={state.diff?.path === rel}
                t={t}
                onToggle={onToggle}
                onOpen={onOpen}
                onDiff={onDiff}
              />
            )
          })}
        </div>
      </div>
      {deleted.length > 0 && (
        <section className={css.deleted} data-files-deleted aria-label={t('deleted.list')}>
          <h3 className={css.deletedTitle}>{t('deleted.heading')}</h3>
          <ul className={css.deletedList} role="tree" aria-label={t('deleted.list')}>
            {deleted.map(row => (
              <li
                key={row.path}
                className={clsx(css.item, css.deletedRow)}
                data-files-entry="deleted"
                data-files-path={row.path}
                data-files-deleted-row
                role="treeitem"
                aria-level={1}
              >
                <div className={clsx(css.row, css.fileRow, css.gitDirty)} data-files-git="deleted">
                  <MaterialFileIcon name={row.name} size={16} className={css.fileIcon} />
                  <span className={css.deletedPath} title={row.path}>{row.path}</span>
                  <ChangeCounts
                    added={row.counts?.added}
                    removed={row.counts?.removed}
                    className={css.counts}
                    describeAdded={describeAdded(t)}
                    describeRemoved={describeRemoved(t)}
                  />
                  <GitMark
                    kind="deleted"
                    t={t}
                    path={row.path}
                    active={state.diff?.path === row.path}
                    onDiff={() => { onDiffRelative(row.path) }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state.diff !== null && (
        <section className={css.diffPanel} data-files-diff data-files-diff-path={state.diff.path}>
          <div className={css.diffHeader}>
            <span className={css.diffPath} title={state.diff.path}>{state.diff.path}</span>
            <button
              type="button"
              className={css.diffClose}
              aria-label={t('git.diff.hideFor', { path: state.diff.path })}
              title={t('git.diff.hideFor', { path: state.diff.path })}
              data-files-diff-close
              onClick={() => { actions.diffClosed(tab.id) }}
            >
              <IconCloseOutline16 />
            </button>
          </div>
          <DiffView diff={state.diff.result} busy={state.diff.busy} t={t} className={css.diffBody} />
        </section>
      )}
    </div>
  )
}
