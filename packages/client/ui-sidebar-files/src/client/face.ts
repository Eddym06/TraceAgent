/**
 * The tree's asynchronous half: listing directories, reading the Git overlay
 * and one file's diff, and following the workspace change feed — all written
 * into the store.
 *
 * The component never awaits anything. It calls `start` / `load` / `toggle` /
 * `refreshGit` / `loadDiff`, and this face performs the work and writes the
 * outcome through the store's own actions — the Slot-standard `inject` shape, so
 * the session id is resolved by the framework and the write set stays the store's.
 *
 * ## The incremental cache
 *
 * A directory listing is kept once loaded; the tree never drops the whole cache.
 * The change feed (`workspaceFiles.changes`, which reports the paths instrumented
 * filesystem operations touch) is the invalidation signal: when a path under an
 * already-loaded directory changes, only that one directory is re-listed, and
 * the Git overlay is refreshed once for the whole burst. So the tree grows with
 * the workspace and recomputes only what actually changed, rather than walking
 * everything on every edit. The reload control still exists for a full manual
 * refresh.
 *
 * One level has one listing in force: asking for a level again — reload, a
 * directory reopened after a reset, a feed-driven re-list — retires the listing
 * still in flight for it, whose settlement then writes nothing. Cleanup rides
 * the owner's `signal`.
 */
import type { ClientRemote, RemoteResult } from '@eddym06/traceagent-api-remotes/client'
import type { BoundActions } from '@eddym06/traceagent-client-store'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ChangeSource } from './change-source.ts'
import type { DirLevel, createFilesStore } from './store.ts'

/** How long to wait after the last change before refreshing the Git overlay, coalescing bursts. */
const GIT_REFRESH_DEBOUNCE_MS = 400

/**
 * One directory listing, bound to a Remote face.
 *
 * The session travels with the call because the endpoint resolves the workspace
 * root from it: the same path means different directories in different sessions.
 * A Remote call does not reject — the result carries the failure.
 */
export type ListWorkspaceDirectory = (
  sessionId: SessionId,
  path: string,
  signal: AbortSignal,
) => Promise<RemoteResult<DirLevel>>

/** The change-source seam this face reads, re-exported where the face is. */
export type {
  ChangeLineCounts, ChangeSource, ChangeSourceRemote, FollowWorkspaceChanges,
  GitOverlayData, ReadWorkspaceGit, ReadWorkspaceGitDiff,
} from './change-source.ts'
export { combinedChangeSource, createChangeStream, gitChangeSource, sessionChangeSource } from './change-source.ts'

/**
 * Bind the listing to one Remote face, keeping only what the tree stores.
 * @param remote - the Client Remote face carrying the `workspaceFiles` namespace.
 * @returns the listing the tree's face performs.
 */
export function createList(remote: { readonly workspaceFiles: Pick<ClientRemote['workspaceFiles'], 'list'> }): ListWorkspaceDirectory {
  return async (sessionId, path, signal) => {
    const result = await remote.workspaceFiles.list(sessionId, path, signal)
    if (!result.ok) return result
    return { ok: true, value: { entries: result.value.entries, truncated: result.value.truncated } }
  }
}

/**
 * The absolute path of one child entry.
 *
 * Joined with `/` whatever the parent's separators: the Host resolves mixed
 * separators, and the tree only needs a stable key.
 * @param parent - absolute path of the listed directory.
 * @param name - the entry's basename.
 * @returns the child's absolute path.
 */
export function childPath(parent: string, name: string): string {
  return `${parent.replace(/[/\\]+$/, '')}/${name}`
}

/**
 * The absolute path of a path's parent directory, or `undefined` at a root.
 * @param path - an absolute path, either separator.
 * @returns the parent directory's path, or `undefined` when there is no segment to drop.
 */
export function parentPath(path: string): string | undefined {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (at <= 0) return undefined
  return path.slice(0, at)
}

/**
 * One entry's workspace-relative, `/`-joined path — the key the Git overlay uses.
 * @param root - absolute workspace root, either separator, trailing separators ignored.
 * @param path - absolute path under the root (a tree row's key).
 * @returns the `/`-joined path relative to the root, or `''` for the root itself.
 */
export function workspaceRelative(root: string, path: string): string {
  const base = root.replace(/[/\\]+$/, '')
  if (path === base) return ''
  const rel = path.startsWith(base) ? path.slice(base.length) : path
  return rel.replace(/^[/\\]+/, '').replace(/\\/g, '/')
}

/** The tree's injected business face, as the body receives it. */
export interface FilesInjected {
  /**
   * Seed this tab's tree, list its root, read its Git overlay, and follow the change feed.
   * @param tabId - the tab being drawn.
   * @param root - absolute path of the workspace root.
   * @param signal - the tab record's lifetime.
   */
  readonly start: (tabId: TabId, root: string, signal: AbortSignal) => void
  /**
   * List one directory into the store.
   * @param tabId - the tab being drawn.
   * @param path - absolute directory path.
   * @param signal - the tab record's lifetime.
   */
  readonly load: (tabId: TabId, path: string, signal: AbortSignal) => void
  /**
   * Open or collapse one directory, listing it the first time it opens.
   * @param tabId - the tab being drawn.
   * @param path - absolute directory path.
   * @param loaded - whether this level already has state.
   * @param signal - the tab record's lifetime.
   */
  readonly toggle: (tabId: TabId, path: string, loaded: boolean, signal: AbortSignal) => void
  /**
   * Re-read the Git overlay for this tab.
   * @param tabId - the tab being drawn.
   * @param signal - the tab record's lifetime.
   */
  readonly refreshGit: (tabId: TabId, signal: AbortSignal) => void
  /**
   * Read one changed file's diff and open it at the bottom of the pane.
   * @param tabId - the tab being drawn.
   * @param path - workspace-relative path whose diff was asked for.
   * @param signal - the tab record's lifetime.
   */
  readonly loadDiff: (tabId: TabId, path: string, signal: AbortSignal) => void
}

/**
 * Bind the tree's face to one listing and one change source.
 * @param list - the bound `workspaceFiles.list` call.
 * @param source - the change source: overlay, one path's patch, and the staleness feed.
 * @returns the Slot `inject` factory: session and bound actions in, face out.
 */
export function filesFace(
  list: ListWorkspaceDirectory,
  source: ChangeSource,
): (sessionId: SessionId, actions: BoundActions<ReturnType<typeof createFilesStore>>) => FilesInjected {
  const gitStatus = source.status
  const gitDiff = source.diff
  const changes = source.subscribe
  return (
    sessionId: SessionId,
    actions: BoundActions<ReturnType<typeof createFilesStore>>,
  ): FilesInjected => {
    /** Per tab, per absolute path: the listing generation a settlement must match; the latest request wins. */
    const generations = new Map<TabId, Map<string, number>>()
    /** Per tab, per workspace-relative path: the diff generation a settlement must match. */
    const diffGenerations = new Map<TabId, Map<string, number>>()
    /** Per tab: the absolute directory paths whose level is currently loaded, so the feed re-lists only those. */
    const loadedDirs = new Map<TabId, Set<string>>()
    /** Per tab: a pending debounced Git refresh, and a monotonic pulse tick. */
    const gitTimers = new Map<TabId, ReturnType<typeof setTimeout>>()
    let pulseTick = 0

    const nextGeneration = (tabId: TabId, path: string): number => {
      const byPath = generations.get(tabId) ?? new Map<string, number>()
      generations.set(tabId, byPath)
      const generation = (byPath.get(path) ?? 0) + 1
      byPath.set(path, generation)
      return generation
    }
    const nextDiffGeneration = (tabId: TabId, path: string): number => {
      const byPath = diffGenerations.get(tabId) ?? new Map<string, number>()
      diffGenerations.set(tabId, byPath)
      const generation = (byPath.get(path) ?? 0) + 1
      byPath.set(path, generation)
      return generation
    }
    const load = (tabId: TabId, path: string, signal: AbortSignal): void => {
      if (signal.aborted) return
      const generation = nextGeneration(tabId, path)
      actions.loading(tabId, path)
      void list(sessionId, path, signal).then((result) => {
        // A newer listing of this level was asked for since, or the record is
        // gone and its bookkeeping with it: nothing left for this one to write.
        if (generations.get(tabId)?.get(path) !== generation) return
        if (result.ok) {
          ;(loadedDirs.get(tabId) ?? loadedDirs.set(tabId, new Set()).get(tabId))?.add(path)
          actions.loaded(tabId, path, result.value)
        } else actions.failed(tabId, path, result.error)
      })
    }
    const refreshGit = (tabId: TabId, signal: AbortSignal): void => {
      if (signal.aborted) return
      void gitStatus(sessionId, signal).then((result) => {
        if (signal.aborted) return
        if (result.ok) actions.gitLoaded(tabId, result.value.available, result.value.byPath, result.value.counts)
        // A failed status leaves the overlay as it was; a transient carrier
        // error should not blank colours the last good read established.
      })
    }
    const loadDiff = (tabId: TabId, path: string, signal: AbortSignal): void => {
      if (signal.aborted) return
      const generation = nextDiffGeneration(tabId, path)
      actions.diffOpened(tabId, path)
      void gitDiff(sessionId, path, signal).then((result) => {
        // The reader left this path, asked again, or the record ended: this
        // settlement has no open panel to write to.
        if (signal.aborted) return
        if (diffGenerations.get(tabId)?.get(path) !== generation) return
        if (result.ok) actions.diffLoaded(tabId, path, result.value)
        else actions.diffFailed(tabId, path)
      })
    }
    const scheduleGitRefresh = (tabId: TabId, signal: AbortSignal): void => {
      const existing = gitTimers.get(tabId)
      if (existing !== undefined) clearTimeout(existing)
      gitTimers.set(tabId, setTimeout(() => {
        gitTimers.delete(tabId)
        refreshGit(tabId, signal)
      }, GIT_REFRESH_DEBOUNCE_MS))
    }
    const follow = (tabId: TabId, signal: AbortSignal): void => {
      void (async () => {
        try {
          for await (const frame of changes(sessionId, signal)) {
            if (signal.aborted) return
            if (frame.kind !== 'change') continue
            const absolute = frame.change.absolutePath
            actions.pulsed(tabId, absolute, (pulseTick += 1))
            const parent = parentPath(absolute)
            if (parent !== undefined && loadedDirs.get(tabId)?.has(parent) === true) load(tabId, parent, signal)
            scheduleGitRefresh(tabId, signal)
          }
        } catch {
          // The stream ends with the record (its signal) or a carrier drop;
          // either way there is nothing to write, and reload re-establishes it.
        }
      })()
    }
    return {
      start(tabId, root, signal) {
        actions.start(tabId, root)
        signal.addEventListener('abort', () => {
          const timer = gitTimers.get(tabId)
          if (timer !== undefined) clearTimeout(timer)
          gitTimers.delete(tabId)
          generations.delete(tabId)
          diffGenerations.delete(tabId)
          loadedDirs.delete(tabId)
          actions.forget(tabId)
        }, { once: true })
        load(tabId, root, signal)
        refreshGit(tabId, signal)
        follow(tabId, signal)
      },
      load,
      toggle(tabId, path, loaded, signal) {
        actions.toggled(tabId, path)
        if (!loaded) load(tabId, path, signal)
      },
      refreshGit,
      loadDiff,
    }
  }
}
