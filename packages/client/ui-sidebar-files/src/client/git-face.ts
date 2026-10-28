/**
 * The Git Tree view's asynchronous half: reading status and branch, applying
 * staging mutations, committing, and pushing/pulling — all written into the
 * store, plus following the workspace change feed to keep the view current.
 *
 * The component never awaits anything. It calls the injected operations, and
 * this face performs the work through the `workspaceGit` Remote and writes the
 * outcome through the store's own actions. Cleanup rides the owner's `signal`.
 */
import type { ClientRemote, RemoteFailure } from '@eddym06/traceagent-api-remotes/client'
import type { BoundActions } from '@eddym06/traceagent-client-store'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {
  WorkspaceGitApplyOp, WorkspaceGitBackups, WorkspaceGitEntry, WorkspaceGitRestore,
  WorkspaceGitSyncDirection, WorkspaceSessionChange,
} from '@eddym06/traceagent-api-workspace-git/types'
import type { createGitStore } from './git-store.ts'

/** How long to wait after the last change before re-reading status, coalescing bursts. */
const REFRESH_DEBOUNCE_MS = 400

/** The slice of the Client Remote face the Git view calls. */
export type GitPanelRemote = {
  readonly workspaceGit: Pick<ClientRemote['workspaceGit'], 'status' | 'branch' | 'apply' | 'commit' | 'sync' | 'diff' | 'history' | 'commitDetails' | 'backups' | 'restoreBackup' | 'sessionStatus' | 'sessionDiff'>
  readonly workspaceFiles: Pick<ClientRemote['workspaceFiles'], 'changes'>
}

/** The Git view's injected operations, as the panel receives them. */
export interface GitInjected {
  /** Seed the tab, read status + branch, and follow the change feed. */
  readonly start: (tabId: TabId, signal: AbortSignal) => void
  /** Re-read status and branch. */
  readonly refresh: (tabId: TabId, signal: AbortSignal) => void
  /** Stage, unstage, or discard a set of workspace-relative paths, then refresh. */
  readonly apply: (tabId: TabId, op: WorkspaceGitApplyOp, paths: readonly string[], signal: AbortSignal) => void
  /** Commit the staged changes with the given message, then refresh. */
  readonly commit: (tabId: TabId, message: string, signal: AbortSignal) => void
  /** Push or pull against the upstream, then refresh. */
  readonly sync: (tabId: TabId, direction: WorkspaceGitSyncDirection, signal: AbortSignal) => void
  /** Read one path's diff into the store for the diff view. */
  readonly loadDiff: (tabId: TabId, path: string, signal: AbortSignal) => void
  /** Read the first or next history page; offset zero refreshes the graph. */
  readonly loadHistory: (tabId: TabId, offset: number, signal: AbortSignal) => void
  /** Select a real commit and read its message and first-parent file changes. */
  readonly loadCommitDetails: (tabId: TabId, hash: string, signal: AbortSignal) => void
  /** The safety copies of uncommitted work, newest first; `undefined` when they cannot be read. */
  readonly listBackups: (signal: AbortSignal) => Promise<WorkspaceGitBackups | undefined>
  /** Write one safety copy into a folder of the workspace; `undefined` when that fails. */
  readonly restoreBackup: (ref: string, signal: AbortSignal) => Promise<WorkspaceGitRestore | undefined>
}

/** One journal change in the shape the Git rows draw: no index, only an unstaged mark. */
function entryFromSessionChange(change: WorkspaceSessionChange): WorkspaceGitEntry {
  const worktree = change.kind === 'untracked' || change.kind === 'added' ? 'A' : change.kind === 'deleted' ? 'D' : 'M'
  return {
    path: change.path,
    kind: change.kind,
    staged: false,
    index: ' ',
    worktree,
    ...change.from === undefined ? {} : { from: change.from },
  }
}

/** Turn a Remote failure into a notice key and params for the panel to render. */
function noticeForFailure(failure: RemoteFailure): { key: string; params?: Record<string, string> } {
  if (failure.code === 'workspace-git/nothing-to-commit') return { key: 'git.notice.nothingToCommit' }
  return { key: 'git.notice.failed', params: { message: failure.message } }
}

/**
 * Bind the Git view's face to one Remote face.
 * @param remote - the Client Remote carrying `workspaceGit` and `workspaceFiles.changes`.
 * @returns the Slot `inject` factory: session and bound actions in, operations out.
 */
export function gitFace(
  remote: GitPanelRemote,
): (sessionId: SessionId, actions: BoundActions<ReturnType<typeof createGitStore>>) => GitInjected {
  return (sessionId, actions): GitInjected => {
    const timers = new Map<TabId, ReturnType<typeof setTimeout>>()
    const statusReads = new Map<TabId, number>()
    const historyReads = new Map<TabId, number>()
    const detailReads = new Map<TabId, number>()
    const diffReads = new Map<TabId, number>()
    const modes = new Map<TabId, 'git' | 'session'>()

    const loadHistory = (tabId: TabId, offset: number, signal: AbortSignal): void => {
      if (signal.aborted) return
      const generation = (historyReads.get(tabId) ?? 0) + 1
      historyReads.set(tabId, generation)
      actions.historyLoading(tabId, offset)
      void remote.workspaceGit.history(sessionId, offset, signal).then((result) => {
        if (signal.aborted || historyReads.get(tabId) !== generation) return
        if (result.ok) actions.historyLoaded(tabId, result.value, offset > 0)
        else actions.historyFailed(tabId, result.error.message)
      })
    }

    const refresh = (tabId: TabId, signal: AbortSignal): void => {
      if (signal.aborted) return
      loadHistory(tabId, 0, signal)
      const generation = (statusReads.get(tabId) ?? 0) + 1
      statusReads.set(tabId, generation)
      void Promise.all([
        remote.workspaceGit.status(sessionId, signal),
        remote.workspaceGit.branch(sessionId, signal),
        remote.workspaceGit.sessionStatus(sessionId, signal),
      ]).then(([status, branch, journal]) => {
        if (signal.aborted || statusReads.get(tabId) !== generation) return
        if (!status.ok) {
          actions.statusFailed(tabId, { kind: 'error', ...noticeForFailure(status.error) })
          return
        }
        const counts: Record<string, { added?: number; removed?: number }> = {}
        if (journal.ok) {
          for (const change of journal.value.entries) {
            if (change.linesAdded === undefined && change.linesRemoved === undefined) continue
            counts[change.path] = {
              ...change.linesAdded === undefined ? {} : { added: change.linesAdded },
              ...change.linesRemoved === undefined ? {} : { removed: change.linesRemoved },
            }
          }
        }
        // Git describes the workspace when it can; a folder that is not a
        // repository falls back to what this Session's turns changed.
        if (!status.value.available && journal.ok && journal.value.available) {
          modes.set(tabId, 'session')
          actions.loaded(tabId, {
            available: true,
            mode: 'session',
            counts,
            root: journal.value.root,
            branch: null,
            entries: journal.value.entries.map(entryFromSessionChange),
            truncated: journal.value.truncated,
          })
          return
        }
        modes.set(tabId, 'git')
        actions.loaded(tabId, {
          available: status.value.available,
          mode: 'git',
          counts,
          root: status.value.root,
          branch: branch.ok ? branch.value : null,
          entries: status.value.entries,
          truncated: status.value.truncated,
        })
        if (!branch.ok) actions.setNotice(tabId, { kind: 'error', ...noticeForFailure(branch.error) })
      })
    }

    const runMutation = (tabId: TabId, signal: AbortSignal, work: () => Promise<RemoteFailure | null>): void => {
      if (signal.aborted) return
      actions.setBusy(tabId, true)
      actions.setNotice(tabId, null)
      void work().then((failure) => {
        if (signal.aborted) return
        actions.setBusy(tabId, false)
        if (failure !== null) actions.setNotice(tabId, { kind: 'error', ...noticeForFailure(failure) })
        else refresh(tabId, signal)
      })
    }

    const scheduleRefresh = (tabId: TabId, signal: AbortSignal): void => {
      const existing = timers.get(tabId)
      if (existing !== undefined) clearTimeout(existing)
      timers.set(tabId, setTimeout(() => {
        timers.delete(tabId)
        refresh(tabId, signal)
      }, REFRESH_DEBOUNCE_MS))
    }

    const follow = (tabId: TabId, signal: AbortSignal): void => {
      void (async () => {
        try {
          for await (const frame of remote.workspaceFiles.changes(sessionId, signal)) {
            if (signal.aborted) return
            if (frame.kind === 'change') scheduleRefresh(tabId, signal)
          }
        } catch {
          // The stream ends with the record or a carrier drop; refresh re-reads on demand.
        }
      })()
    }

    return {
      start(tabId, signal) {
        actions.start(tabId)
        signal.addEventListener('abort', () => {
          const timer = timers.get(tabId)
          if (timer !== undefined) clearTimeout(timer)
          timers.delete(tabId)
          statusReads.delete(tabId)
          historyReads.delete(tabId)
          detailReads.delete(tabId)
          diffReads.delete(tabId)
          modes.delete(tabId)
          actions.forget(tabId)
        }, { once: true })
        refresh(tabId, signal)
        follow(tabId, signal)
      },
      refresh,
      loadHistory,
      loadCommitDetails(tabId, hash, signal) {
        if (signal.aborted) return
        const generation = (detailReads.get(tabId) ?? 0) + 1
        detailReads.set(tabId, generation)
        actions.selectCommit(tabId, hash)
        void remote.workspaceGit.commitDetails(sessionId, hash, signal).then((result) => {
          if (signal.aborted || detailReads.get(tabId) !== generation) return
          actions.commitDetailsLoaded(tabId, hash, result.ok ? result.value : null, result.ok ? null : result.error.message)
        })
      },
      apply(tabId, op, paths, signal) {
        runMutation(tabId, signal, async () => {
          const result = await remote.workspaceGit.apply(sessionId, op, paths, signal)
          return result.ok ? null : result.error
        })
      },
      commit(tabId, message, signal) {
        runMutation(tabId, signal, async () => {
          const result = await remote.workspaceGit.commit(sessionId, message, signal)
          if (!result.ok) return result.error
          if (!signal.aborted) {
            actions.setMessage(tabId, '')
            actions.setNotice(tabId, { kind: 'info', key: 'git.notice.committed', params: { hash: result.value.hash } })
          }
          return null
        })
      },
      sync(tabId, direction, signal) {
        runMutation(tabId, signal, async () => {
          const result = await remote.workspaceGit.sync(sessionId, direction, signal)
          if (!result.ok) return result.error
          if (!signal.aborted) {
            actions.setNotice(tabId, { kind: 'info', key: direction === 'push' ? 'git.notice.pushed' : 'git.notice.pulled' })
          }
          return null
        })
      },
      async listBackups(signal) {
        const result = await remote.workspaceGit.backups(sessionId, signal)
        return result.ok ? result.value : undefined
      },
      async restoreBackup(ref, signal) {
        const result = await remote.workspaceGit.restoreBackup(sessionId, ref, signal)
        return result.ok ? result.value : undefined
      },
      loadDiff(tabId, path, signal) {
        if (signal.aborted) return
        const generation = (diffReads.get(tabId) ?? 0) + 1
        diffReads.set(tabId, generation)
        const read = modes.get(tabId) === 'session'
          ? remote.workspaceGit.sessionDiff(sessionId, path, signal)
          : remote.workspaceGit.diff(sessionId, path, signal)
        void read.then((result) => {
          if (signal.aborted || diffReads.get(tabId) !== generation) return
          actions.diffLoaded(tabId, result.ok ? result.value : null)
        })
      },
    }
  }
}
