/**
 * Where the Files pane's change list comes from.
 *
 * The pane draws one overlay — a change category per workspace-relative path,
 * plus the line counts of the change when the source measured them — and opens
 * one patch per path. Two sources answer that:
 *
 * - `git` compares the workspace with its last commit (`workspaceGit.status`
 *   and `workspaceGit.diff`), and reports no line counts.
 * - `session` compares it with the bytes this Session's turns started from, as
 *   the Host's change journal recorded them (`workspaceGit.sessionStatus` and
 *   `workspaceGit.sessionDiff`), and reports counts for every text change.
 *
 * A third source is added by implementing {@link ChangeSource} and handing it to
 * `filesFace`: nothing in the tree, the store, or the body names a source.
 */
import type { ClientRemote } from '@eddym06/traceagent-api-remotes/client'
import type { RemoteResult } from '@eddym06/traceagent-api-remotes/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceGitDiff, WorkspaceGitStatusKind } from '@eddym06/traceagent-api-workspace-git/types'

/** Lines one path's change added and removed, each absent when it was never measured. */
export interface ChangeLineCounts {
  /** Lines the change added, or absent when the source or the side could not measure it. */
  readonly added?: number
  /** Lines the change removed, under the same condition. */
  readonly removed?: number
}

/** The change overlay a single status read yields, already reduced to what the tree stores. */
export interface GitOverlayData {
  /** Whether this source can describe the workspace at all. */
  readonly available: boolean
  /** Change category by workspace-relative, `/`-joined path. */
  readonly byPath: Record<string, WorkspaceGitStatusKind>
  /** Measured line counts by the same key; a path absent here has no measured counts. */
  readonly counts: Record<string, ChangeLineCounts>
}

/** One status read, bound to a Remote face. */
export type ReadWorkspaceGit = (sessionId: SessionId, signal: AbortSignal) => Promise<RemoteResult<GitOverlayData>>

/** One changed file's diff read, bound to a Remote face. */
export type ReadWorkspaceGitDiff = (
  sessionId: SessionId,
  path: string,
  signal: AbortSignal,
) => Promise<RemoteResult<WorkspaceGitDiff>>

/** One workspace change stream, bound to a Remote face. */
export type FollowWorkspaceChanges = (
  sessionId: SessionId,
  signal: AbortSignal,
) => AsyncIterable<{ readonly kind: 'ready' } | { readonly kind: 'change'; readonly change: { readonly absolutePath: string } }>

/**
 * One source of the pane's changes: the overlay, one path's patch, and the
 * stream that says when to read them again.
 */
export interface ChangeSource {
  /** Read the whole overlay for a session. */
  readonly status: ReadWorkspaceGit
  /** Read one changed path's patch. */
  readonly diff: ReadWorkspaceGitDiff
  /**
   * Follow the workspace writes that make the overlay stale.
   *
   * Both shipped sources watch the same instrumented-filesystem feed, which
   * reports every write the agent, a tool, or an undo performs.
   */
  readonly subscribe: FollowWorkspaceChanges
}

/** The slice of the Client Remote face these sources call, as the Host declares it. */
export type ChangeSourceRemote = {
  readonly workspaceFiles: Pick<ClientRemote['workspaceFiles'], 'changes'>
  readonly workspaceGit: Pick<ClientRemote['workspaceGit'], 'status' | 'diff' | 'sessionStatus' | 'sessionDiff'>
}

/**
 * Bind the change feed to one Remote face.
 * @param remote - the Client Remote face carrying `workspaceFiles.changes`.
 * @returns the change stream a source follows.
 */
export function createChangeStream(remote: { readonly workspaceFiles: Pick<ClientRemote['workspaceFiles'], 'changes'> }): FollowWorkspaceChanges {
  return (sessionId, signal) => remote.workspaceFiles.changes(sessionId, signal)
}

/**
 * The Git source: the workspace against its last commit.
 * @param remote - the Client Remote face carrying `workspaceGit` and `workspaceFiles`.
 * @returns the source the tree reads first.
 */
export function gitChangeSource(remote: ChangeSourceRemote): ChangeSource {
  return {
    status: async (sessionId, signal) => {
      const result = await remote.workspaceGit.status(sessionId, signal)
      if (!result.ok) return result
      const byPath: Record<string, WorkspaceGitStatusKind> = {}
      for (const entry of result.value.entries) byPath[entry.path] = entry.kind
      // `git status` reports categories, not line counts: the numbers the tree
      // shows beside a badge are the journal's, not Git's.
      return { ok: true, value: { available: result.value.available, byPath, counts: {} } }
    },
    diff: (sessionId, path, signal) => remote.workspaceGit.diff(sessionId, path, signal),
    subscribe: createChangeStream(remote),
  }
}

/**
 * The Session source: the workspace against the bytes this Session's turns
 * started from, which works in a folder that is not a repository.
 * @param remote - the Client Remote face carrying `workspaceGit` and `workspaceFiles`.
 * @returns the source the tree reads when Git cannot describe the workspace.
 */
export function sessionChangeSource(remote: ChangeSourceRemote): ChangeSource {
  return {
    status: async (sessionId, signal) => {
      const result = await remote.workspaceGit.sessionStatus(sessionId, signal)
      if (!result.ok) return result
      const byPath: Record<string, WorkspaceGitStatusKind> = {}
      const counts: Record<string, ChangeLineCounts> = {}
      for (const entry of result.value.entries) {
        byPath[entry.path] = entry.kind
        if (entry.linesAdded === undefined && entry.linesRemoved === undefined) continue
        counts[entry.path] = {
          ...entry.linesAdded === undefined ? {} : { added: entry.linesAdded },
          ...entry.linesRemoved === undefined ? {} : { removed: entry.linesRemoved },
        }
      }
      return { ok: true, value: { available: result.value.available, byPath, counts } }
    },
    diff: (sessionId, path, signal) => remote.workspaceGit.sessionDiff(sessionId, path, signal),
    subscribe: createChangeStream(remote),
  }
}

/**
 * The source the pane installs: what Git reports, plus what this Session's own turns changed.
 *
 * A reviewer wants every file the agent edited, and Git alone misses the ones it
 * already committed or that sit in an ignored or non-repository folder, while the
 * journal alone misses what the user changed by hand. So the overlay is their
 * union: a path both sources know is described by Git (its patch is against the
 * last commit) and measured by the journal (Git reports no line counts), and a
 * path only the journal knows is read from the journal. When Git cannot describe
 * the workspace at all, the journal stands alone.
 *
 * The status read decides which source answers each path, and the decision sticks
 * until the next status read replaces it, so a patch always comes from the source
 * that produced the overlay the reader clicked. A Git read that fails is returned
 * as it is — the tree keeps the overlay it already had rather than swapping
 * sources on a carrier error — and a journal read that fails beside a working Git
 * read only costs the journal's extra paths and counts.
 * @param remote - the Client Remote face carrying `workspaceGit` and `workspaceFiles`.
 * @returns the composite source.
 */
export function combinedChangeSource(remote: ChangeSourceRemote): ChangeSource {
  const git = gitChangeSource(remote)
  const session = sessionChangeSource(remote)
  /** Per session: the paths only the journal described; every other path is Git's. */
  const journalOnly = new Map<SessionId, ReadonlySet<string>>()
  /** Per session: whether Git described the workspace at the last status read. */
  const gitDescribed = new Map<SessionId, boolean>()
  return {
    status: async (sessionId, signal) => {
      const fromGit = await git.status(sessionId, signal)
      if (!fromGit.ok) return fromGit
      const fromSession = await session.status(sessionId, signal)
      if (!fromGit.value.available) {
        if (!fromSession.ok) return fromSession
        gitDescribed.set(sessionId, false)
        journalOnly.set(sessionId, new Set(Object.keys(fromSession.value.byPath)))
        return fromSession
      }
      gitDescribed.set(sessionId, true)
      if (!fromSession.ok || !fromSession.value.available) {
        journalOnly.set(sessionId, new Set())
        return fromGit
      }
      const extra = new Set(Object.keys(fromSession.value.byPath).filter(path => fromGit.value.byPath[path] === undefined))
      journalOnly.set(sessionId, extra)
      return {
        ok: true,
        value: {
          available: true,
          byPath: { ...fromSession.value.byPath, ...fromGit.value.byPath },
          counts: { ...fromGit.value.counts, ...fromSession.value.counts },
        },
      }
    },
    diff: (sessionId, path, signal) => {
      const fromJournal = gitDescribed.get(sessionId) === false || journalOnly.get(sessionId)?.has(path) === true
      return (fromJournal ? session : git).diff(sessionId, path, signal)
    },
    // One feed serves both: it reports every instrumented write, whichever
    // source reads it afterwards.
    subscribe: git.subscribe,
  }
}
