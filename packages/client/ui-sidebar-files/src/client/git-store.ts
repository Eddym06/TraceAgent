/**
 * The Git Tree (Source Control) view's state: the workspace's branch standing,
 * its changed paths, the commit-message draft, and whether a mutation is in
 * flight — all keyed by tab, like the file tree's own store.
 *
 * Writers run between `start` and `forget`: the owner's `signal` ends a bucket's
 * life, and the face stops dispatching once it aborts.
 */
import { defineStore, type EngineStoreHandle } from '@eddym06/traceagent-client-store'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'
import type { WorkspaceGitBranch, WorkspaceGitDiff, WorkspaceGitEntry } from '@eddym06/traceagent-api-workspace-git/types'
import type { WorkspaceGitHistory, WorkspaceGitHistoryEntry, WorkspaceGitCommitDetails } from '@eddym06/traceagent-api-workspace-git/types'

/**
 * A transient notice shown under the header: an error, or a commit/sync summary.
 * The text is a locale key plus params so the panel renders it through `t`.
 */
export interface GitNotice {
  /** Whether the notice reports a failure or an informational result. */
  readonly kind: 'error' | 'info'
  /** Locale key under the `sidebarFiles` namespace. */
  readonly key: string
  /** Interpolation params for the key. */
  readonly params?: Readonly<Record<string, string | number>>
}

/** One tab's Source Control view. */
export interface GitPanelTab {
  /** Whether a status has ever been read (before the first, the panel shows a spinner). */
  loaded: boolean
  /** Whether the workspace is a Git repository the Host can read, or the session journal stands in for it. */
  available: boolean
  /**
   * Where the change list comes from: Git itself, or this Session's change
   * journal when the workspace is not a repository (no stage/commit/history).
   */
  mode: 'git' | 'session'
  /** Measured line counts by path, from the journal; a path absent here was never measured. */
  counts: Readonly<Record<string, { readonly added?: number; readonly removed?: number }>>
  /** Absolute working-tree root, when available. */
  root?: string | undefined
  /** The branch standing, or `null` before the first read or when unavailable. */
  branch: WorkspaceGitBranch | null
  /** Every changed path, as `git status` reports it. */
  entries: readonly WorkspaceGitEntry[]
  /** The status report hit the entry cap and the rest was dropped. */
  truncated: boolean
  /** The commit-message draft. */
  message: string
  /** Whether a stage/commit/sync mutation is currently running. */
  busy: boolean
  /** The latest transient notice, or `null`. */
  notice: GitNotice | null
  /** The workspace-relative path whose diff is open, or `null`. */
  selected: string | null
  /** The loaded diff for {@link selected}, or `null` while loading or none. */
  diff: WorkspaceGitDiff | null
  /** Whether the selected file's diff is being read. */
  diffBusy: boolean
  /** The path awaiting discard confirmation, or `null`. */
  confirmingDiscard: string | null
  /** Whether the changes area is folded above the graph. */
  changesCollapsed: boolean
  /** Loaded history pages. */
  history: readonly WorkspaceGitHistoryEntry[]
  /** Whether the first history request has settled. */
  historyLoaded: boolean
  /** Whether a history page is being read. */
  historyBusy: boolean
  /** Next history offset; absent after the final page. */
  historyNext: number | undefined
  /** Offset of the current or failed page, for an exact retry. */
  historyOffset: number
  /** Latest history failure, independent of status. */
  historyError: string | null
  /** Selected commit object id. */
  selectedCommit: string | null
  /** Selected commit's full message and changed paths. */
  commitDetails: WorkspaceGitCommitDetails | null
  /** Whether selected commit details are being read. */
  commitDetailsBusy: boolean
  /** Selected commit failure, independent of history. */
  commitDetailsError: string | null
}

/** Every tab's Source Control view, keyed by tab id. */
export interface GitState {
  byTab: Record<TabId, GitPanelTab>
}

/**
 * One tab's bucket, which every writer after `start` relies on.
 * @param state - the draft.
 * @param tabId - the tab being written.
 * @returns the tab's view.
 */
function bucket(state: GitState, tabId: TabId): GitPanelTab {
  const view = state.byTab[tabId]
  if (view === undefined) throw new Error(`ui-sidebar-files: no Git view for tab "${tabId}"`)
  return view
}

/** The Git view store's write set; every action names the tab it writes. */
type GitActions = {
  start: (draft: GitState, tabId: TabId) => void
  loaded: (draft: GitState, tabId: TabId, view: {
    available: boolean
    mode: 'git' | 'session'
    counts: Readonly<Record<string, { readonly added?: number; readonly removed?: number }>>
    root: string | undefined
    branch: WorkspaceGitBranch | null
    entries: readonly WorkspaceGitEntry[]
    truncated: boolean
  }) => void
  setMessage: (draft: GitState, tabId: TabId, message: string) => void
  setBusy: (draft: GitState, tabId: TabId, busy: boolean) => void
  setNotice: (draft: GitState, tabId: TabId, notice: GitNotice | null) => void
  statusFailed: (draft: GitState, tabId: TabId, notice: GitNotice) => void
  select: (draft: GitState, tabId: TabId, path: string | null) => void
  diffLoaded: (draft: GitState, tabId: TabId, diff: WorkspaceGitDiff | null) => void
  confirmDiscard: (draft: GitState, tabId: TabId, path: string | null) => void
  forget: (draft: GitState, tabId: TabId) => void
  collapseChanges: (draft: GitState, tabId: TabId, collapsed: boolean) => void
  historyLoading: (draft: GitState, tabId: TabId, offset: number) => void
  historyLoaded: (draft: GitState, tabId: TabId, history: WorkspaceGitHistory, append: boolean) => void
  historyFailed: (draft: GitState, tabId: TabId, message: string) => void
  selectCommit: (draft: GitState, tabId: TabId, hash: string | null) => void
  commitDetailsLoaded: (
    draft: GitState, tabId: TabId, hash: string, details: WorkspaceGitCommitDetails | null, error: string | null,
  ) => void
}

/**
 * Declare the Source Control view's store, one instance per session.
 * @returns the store handle to declare on the registration.
 */
export function createGitStore(): EngineStoreHandle<GitState, GitActions> {
  return defineStore({
    init: (): GitState => ({ byTab: {} }),
    actions: {
      /** Settle a failed initial load so it can be retried from the panel. */
      statusFailed: (d, tabId: TabId, notice: GitNotice) => { const tab = bucket(d, tabId); tab.loaded = true; tab.notice = notice },
      /** Fold or unfold changes while leaving the history available. */
      collapseChanges: (d, tabId: TabId, collapsed: boolean) => { bucket(d, tabId).changesCollapsed = collapsed },
      /** Start a history read without discarding the last successful page. */
      historyLoading: (d, tabId: TabId, offset: number) => {
        const tab = bucket(d, tabId); tab.historyBusy = true; tab.historyError = null; tab.historyOffset = offset
      },
      /** Replace or append a page, deduplicating commits that moved between reads. */
      historyLoaded: (d, tabId: TabId, history: WorkspaceGitHistory, append: boolean) => {
        const tab = bucket(d, tabId)
        const previous = append ? tab.history : []
        const hashes = new Set(previous.map(entry => entry.hash))
        tab.history = [...previous, ...history.entries.filter(entry => !hashes.has(entry.hash))]
        tab.historyNext = history.nextOffset
        tab.historyBusy = false
        tab.historyLoaded = true
        tab.historyError = null
      },
      /** Keep prior history visible and offer a retry after a failure. */
      historyFailed: (d, tabId: TabId, message: string) => {
        const tab = bucket(d, tabId); tab.historyBusy = false; tab.historyLoaded = true; tab.historyError = message
      },
      /** Select a commit and clear the preceding detail read. */
      selectCommit: (d, tabId: TabId, hash: string | null) => {
        const tab = bucket(d, tabId)
        tab.selectedCommit = hash; tab.commitDetails = null; tab.commitDetailsError = null; tab.commitDetailsBusy = hash !== null
      },
      /** Publish details only while their commit is still selected. */
      commitDetailsLoaded: (d, tabId: TabId, hash: string, details: WorkspaceGitCommitDetails | null, error: string | null) => {
        const tab = bucket(d, tabId)
        if (tab.selectedCommit !== hash) return
        tab.commitDetails = details; tab.commitDetailsError = error; tab.commitDetailsBusy = false
      },
      /**
       * Seed one tab's Source Control view, empty until the first status read.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       */
      start: (d, tabId: TabId) => {
        d.byTab[tabId] = {
          loaded: false, available: false, mode: 'git', counts: {}, branch: null, entries: [], truncated: false, message: '', busy: false, notice: null,
          selected: null, diff: null, diffBusy: false, confirmingDiscard: null,
          changesCollapsed: false, history: [], historyLoaded: false, historyBusy: false,
          historyNext: undefined, historyOffset: 0, historyError: null,
          selectedCommit: null, commitDetails: null, commitDetailsBusy: false, commitDetailsError: null,
        }
      },
      /**
       * Record a fresh status and branch read.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param view - the status, branch, and root to show.
       */
      loaded: (d, tabId: TabId, view) => {
        const tab = bucket(d, tabId)
        tab.loaded = true
        tab.available = view.available
        tab.mode = view.mode
        tab.counts = view.counts
        tab.root = view.root
        tab.branch = view.branch
        tab.entries = view.entries
        tab.truncated = view.truncated
        if (tab.notice?.kind === 'error') tab.notice = null
        if (tab.selected !== null && !view.entries.some(entry => entry.path === tab.selected)) {
          tab.selected = null; tab.diff = null; tab.diffBusy = false
        }
      },
      /**
       * Update the commit-message draft.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param message - the new draft text.
       */
      setMessage: (d, tabId: TabId, message: string) => {
        bucket(d, tabId).message = message
      },
      /**
       * Mark a mutation as running or settled.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param busy - whether a mutation is in flight.
       */
      setBusy: (d, tabId: TabId, busy: boolean) => {
        bucket(d, tabId).busy = busy
      },
      /**
       * Show or clear the transient notice under the header.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param notice - the notice, or `null` to clear.
       */
      setNotice: (d, tabId: TabId, notice: GitNotice | null) => {
        bucket(d, tabId).notice = notice
      },
      /**
       * Select a path to show its diff (or `null` to close it); clears the loaded
       * diff so the new one loads, and cancels any pending discard confirmation.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - the path to show, or `null` to close the diff.
       */
      select: (d, tabId: TabId, path: string | null) => {
        const tab = bucket(d, tabId)
        tab.selected = path
        tab.diff = null
        tab.diffBusy = path !== null
        tab.confirmingDiscard = null
      },
      /**
       * Record the loaded diff for the selected path (or `null` on failure).
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param diff - the loaded diff, or `null`.
       */
      diffLoaded: (d, tabId: TabId, diff: WorkspaceGitDiff | null) => {
        const tab = bucket(d, tabId)
        tab.diff = diff
        tab.diffBusy = false
      },
      /**
       * Arm or cancel discard confirmation for one path.
       * @param d - draft state.
       * @param tabId - the tab being drawn.
       * @param path - the path awaiting confirmation, or `null` to cancel.
       */
      confirmDiscard: (d, tabId: TabId, path: string | null) => {
        bucket(d, tabId).confirmingDiscard = path
      },
      /**
       * Forget one tab's view, for a tab record that is gone.
       * @param d - draft state.
       * @param tabId - the tab that went away.
       */
      forget: (d, tabId: TabId) => {
        d.byTab = Object.fromEntries(Object.entries(d.byTab).filter(([id]) => id !== tabId))
      },
    },
  })
}
