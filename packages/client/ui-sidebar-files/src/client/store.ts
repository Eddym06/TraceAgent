/**
 * The file tree's view state: which directories are expanded, and what each
 * loaded level contains.
 *
 * The tree is not one resource. A directory listing per level, expanded lazily,
 * is state the type owns — so it lives in a Slot-standard exclusive store
 * (one instance per session), bucketed by tab id because two tabs of this kind
 * in one session expand independently.
 *
 * Writers run between `start` and `forget`: the owner's `signal` is what ends a
 * bucket's life, and the face stops dispatching once it aborts.
 */
import { defineStore, type EngineStoreHandle } from '@eddym06/traceagent-client-store'
import type { RemoteFailure } from '@eddym06/traceagent-api-remotes/client'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'
import type { WorkspaceDirectoryEntry } from '@eddym06/traceagent-api-workspace-files/types'
import type { WorkspaceGitDiff, WorkspaceGitStatusKind } from '@eddym06/traceagent-api-workspace-git/types'
import type { ChangeLineCounts } from './change-source.ts'

/**
 * One directory's contents, as one expanded level of the tree.
 *
 * The endpoint's listing also names the directory as a workspace-relative path;
 * the tree keys every level by absolute path instead, so the adapter drops it.
 */
export interface DirLevel {
  /** The directory's entries, in the endpoint's order. */
  readonly entries: readonly WorkspaceDirectoryEntry[]
  /** The listing hit the endpoint's entry cap, so entries are missing. */
  readonly truncated: boolean
}

/** What one directory level is doing right now. */
export type LevelState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly level: DirLevel }
  | { readonly kind: 'failed'; readonly failure: RemoteFailure }

/**
 * The workspace's change overlay: which paths differ from what the source
 * compares against, so the tree can colour a changed file and badge a folder
 * holding changed files.
 *
 * Keyed by workspace-relative, `/`-joined path — the same shape `git status`
 * reports and the same a tree row derives from its absolute path against the
 * root, so a lookup needs no second canonicalization.
 */
export interface GitOverlay {
  /** Whether a status has ever been recorded (before the first, the tree paints nothing). */
  loaded: boolean
  /** Whether the source can describe this workspace at all. */
  available: boolean
  /** Change category by workspace-relative path; absent means clean or unknown. */
  byPath: Record<string, WorkspaceGitStatusKind>
  /**
   * Measured line counts by the same path, for the sources that measure them.
   * `git status` reports categories only, so a Git overlay leaves this empty.
   */
  counts: Record<string, ChangeLineCounts>
}

/**
 * One changed file's diff in the Files pane.
 *
 * The path is workspace-relative, the key the Git overlay and
 * `workspaceGit.diff` share. While `busy` is set the previous result is gone:
 * the panel shows the read in flight, not a stale patch for another path.
 */
export interface FilesDiff {
  /** Workspace-relative, `/`-joined path this diff describes. */
  readonly path: string
  /** Whether the Remote read is still in flight. */
  readonly busy: boolean
  /** The settled diff, or `null` before the first result and after a failed read. */
  readonly result: WorkspaceGitDiff | null
}

/**
 * One tab's tree: its root, the levels it has asked for, and what is open.
 *
 * Every path here is absolute: the root is the session's working directory as
 * the Host reports it, and a child is the parent joined with the entry name.
 */
export interface FilesTabState {
  /** Absolute path of the workspace root this tree is rooted at. */
  root: string
  /** Level state by absolute directory path; a path absent here was never asked for. */
  levels: Record<string, LevelState>
  /** Expanded absolute directory paths, root included. */
  expanded: string[]
  /** The Git change overlay for this tree. */
  git: GitOverlay
  /** The changed file whose diff is open at the bottom of the pane, if any. */
  diff: FilesDiff | null
  /**
   * Absolute paths the change feed touched this session, and when (a monotonic
   * tick), so a row can pulse briefly when the agent writes it. A path maps to
   * the tick of its latest observation; the body clears a pulse after it plays.
   */
  pulses: Record<string, number>
}

/** Every tab's tree, keyed by tab id. */
export interface FilesState {
  byTab: Record<TabId, FilesTabState>
}

/**
 * One tab's bucket, which every writer after `start` relies on: the face only
 * dispatches while the record's signal is live, and `forget` runs on its abort.
 * @param state - the draft.
 * @param tabId - the tab being written.
 * @returns the tab's tree.
 */
function bucket(state: FilesState, tabId: TabId): FilesTabState {
  const tree = state.byTab[tabId]
  if (tree === undefined) throw new Error(`ui-sidebar-files: no tree for tab "${tabId}"`)
  return tree
}

/** The tree store's write set; every action names the tab it writes. */
type FilesActions = {
  start: (draft: FilesState, tabId: TabId, root: string) => void
  loading: (draft: FilesState, tabId: TabId, path: string) => void
  loaded: (draft: FilesState, tabId: TabId, path: string, level: DirLevel) => void
  failed: (draft: FilesState, tabId: TabId, path: string, failure: RemoteFailure) => void
  toggled: (draft: FilesState, tabId: TabId, path: string) => void
  gitLoaded: (
    draft: FilesState,
    tabId: TabId,
    available: boolean,
    byPath: Record<string, WorkspaceGitStatusKind>,
    counts: Record<string, ChangeLineCounts>,
  ) => void
  diffOpened: (draft: FilesState, tabId: TabId, path: string) => void
  diffLoaded: (draft: FilesState, tabId: TabId, path: string, diff: WorkspaceGitDiff) => void
  diffFailed: (draft: FilesState, tabId: TabId, path: string) => void
  diffClosed: (draft: FilesState, tabId: TabId) => void
  pulsed: (draft: FilesState, tabId: TabId, path: string, tick: number) => void
  reset: (draft: FilesState, tabId: TabId) => void
  forget: (draft: FilesState, tabId: TabId) => void
}

/**
 * Declare the file tree's store.
 *
 * A factory rather than a shared handle: the registration declares it as an
 * exclusive store, so the framework mints one instance per session.
 * @returns the store handle to declare on the registration.
 */
export function createFilesStore(): EngineStoreHandle<FilesState, FilesActions> {
  return defineStore({
    init: (): FilesState => ({ byTab: {} }),
    actions: {
      /**
       * Seed one tab's tree at its workspace root, with the root expanded.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param root - absolute path of the workspace root.
       */
      start: (d, tabId: TabId, root: string) => {
        d.byTab[tabId] = {
          root,
          levels: {},
          expanded: [root],
          git: { loaded: false, available: false, byPath: {}, counts: {} },
          diff: null,
          pulses: {},
        }
      },
      /**
       * Mark one directory as being listed.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - absolute directory path.
       */
      loading: (d, tabId: TabId, path: string) => {
        bucket(d, tabId).levels[path] = { kind: 'loading' }
      },
      /**
       * Record one directory's contents.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - absolute directory path.
       * @param level - the listing to show under it.
       */
      loaded: (d, tabId: TabId, path: string, level: DirLevel) => {
        bucket(d, tabId).levels[path] = { kind: 'ready', level }
      },
      /**
       * Record why one directory could not be listed.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - absolute directory path.
       * @param failure - the settled Remote failure.
       */
      failed: (d, tabId: TabId, path: string, failure: RemoteFailure) => {
        bucket(d, tabId).levels[path] = { kind: 'failed', failure }
      },
      /**
       * Open a collapsed directory, or collapse an open one.
       *
       * A collapsed level keeps what it loaded, so reopening it draws at once.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - absolute directory path.
       */
      toggled: (d, tabId: TabId, path: string) => {
        const state = bucket(d, tabId)
        const at = state.expanded.indexOf(path)
        if (at >= 0) state.expanded.splice(at, 1)
        else state.expanded.push(path)
      },
      /**
       * Record the workspace's change overlay: whether the source can describe
       * it, the change category of every changed path, and the line counts it
       * measured.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param available - whether the source can describe this workspace.
       * @param byPath - change category by workspace-relative path.
       * @param counts - measured line counts by the same path.
       */
      gitLoaded: (
        d: FilesState,
        tabId: TabId,
        available: boolean,
        byPath: Record<string, WorkspaceGitStatusKind>,
        counts: Record<string, ChangeLineCounts>,
      ) => {
        const state = bucket(d, tabId)
        state.git = { loaded: true, available, byPath, counts }
        // A path that stopped being changed has no diff to keep showing. A
        // result still in flight settles into a closed panel and writes nothing.
        if (state.diff !== null && byPath[state.diff.path] === undefined) state.diff = null
      },
      /**
       * Open one changed file's diff, replacing any other at once.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - workspace-relative path whose diff was asked for.
       */
      diffOpened: (d, tabId: TabId, path: string) => {
        bucket(d, tabId).diff = { path, busy: true, result: null }
      },
      /**
       * Record the settled diff for the path still open.
       *
       * A settlement for a path the reader already left writes nothing, so the
       * panel never swaps a newer request's file.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - workspace-relative path the read asked for.
       * @param diff - the settled diff.
       */
      diffLoaded: (d, tabId: TabId, path: string, diff: WorkspaceGitDiff) => {
        const state = bucket(d, tabId)
        if (state.diff?.path === path) state.diff = { path, busy: false, result: diff }
      },
      /**
       * Record that the open path's diff could not be read.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - workspace-relative path the read asked for.
       */
      diffFailed: (d, tabId: TabId, path: string) => {
        const state = bucket(d, tabId)
        if (state.diff?.path === path) state.diff = { path, busy: false, result: null }
      },
      /**
       * Close the diff panel.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       */
      diffClosed: (d, tabId: TabId) => {
        bucket(d, tabId).diff = null
      },
      /**
       * Mark one absolute path as freshly observed, so its row pulses once.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - absolute path the change feed reported.
       * @param tick - a monotonic tick, newer than any before it.
       */
      pulsed: (d, tabId: TabId, path: string, tick: number) => {
        bucket(d, tabId).pulses[path] = tick
      },
      /**
       * Drop every loaded level, keeping what is expanded.
       *
       * This is the reload gesture's first half: the expanded set says which
       * levels to fetch again.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       */
      reset: (d, tabId: TabId) => {
        bucket(d, tabId).levels = {}
      },
      /**
       * Forget one tab's tree, for a tab record that is gone.
       * @param d - draft state.
       * @param tabId - the tab that went away.
       */
      forget: (d, tabId: TabId) => {
        d.byTab = Object.fromEntries(Object.entries(d.byTab).filter(([id]) => id !== tabId))
      },
    },
  })
}
