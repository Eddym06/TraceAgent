/**
 * Wire types of the `workspaceGit` Remote namespace: the non-destructive Git
 * facts the file tree paints over a workspace, and one file's change against the
 * last commit. Types only — a generated Remote client consumes this module with
 * no Host runtime code.
 *
 * Paths here are workspace-relative and `/`-joined, the same vocabulary the
 * `workspaceFiles.list` tree keys its levels by, so a status entry maps onto a
 * tree row without a second path canonicalization step.
 *
 * @module @eddym06/traceagent-api-workspace-git/types
 */

// Import the protocol module so the declaration at the end of this file
// augments its error map rather than defining an unrelated ambient module.
import type {} from '@eddym06/traceagent-typert-protocol'

/**
 * One file's condition relative to the last commit, collapsed to the single
 * category the tree colours by. The raw two-character porcelain code travels
 * alongside in {@link WorkspaceGitEntry} for a reader that wants to be finer.
 */
export type WorkspaceGitStatusKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'conflicted'

/** One changed path in the workspace, as `git status` reports it. */
export interface WorkspaceGitEntry {
  /** Workspace-relative, `/`-joined path — the same key a tree level uses. */
  readonly path: string
  /** The collapsed category the tree colours by. */
  readonly kind: WorkspaceGitStatusKind
  /** Whether any part of the change is staged (porcelain index column not clean). */
  readonly staged: boolean
  /** The raw porcelain index column (`X`), a single character; a space is clean. */
  readonly index: string
  /** The raw porcelain worktree column (`Y`), a single character; a space is clean. */
  readonly worktree: string
  /** For a rename or copy, the path the file came from; absent otherwise. */
  readonly from?: string
}

/** The workspace's Git status as the tree reads it. */
export interface WorkspaceGitStatus {
  /**
   * Whether the workspace is inside a Git repository this Host can read. When
   * `false` the tree simply paints no status, and `entries` is empty.
   */
  readonly available: boolean
  /** Absolute path of the repository's working-tree root, when available. */
  readonly root?: string
  /** Every changed path, in `git`'s own report order. */
  readonly entries: readonly WorkspaceGitEntry[]
  /** The status report hit the entry cap and the rest was dropped. */
  readonly truncated: boolean
}

/**
 * One path the Session's own turns changed, as the Files tree paints it.
 *
 * A Session change has no index, no staged side, and no porcelain code: it is
 * the difference between the bytes the change journal kept before a turn first
 * touched the path and the file as it is now.
 */
export interface WorkspaceSessionChange {
  /** Workspace-relative, `/`-joined path — the same key a tree level uses. */
  readonly path: string
  /** The collapsed category the tree colours by. */
  readonly kind: WorkspaceGitStatusKind
  /** For an unambiguous rename, the path the file came from; absent otherwise. */
  readonly from?: string
  /** Lines the turns added, absent when a side was binary or over the counting caps. */
  readonly linesAdded?: number
  /** Lines the turns removed, under the same condition. */
  readonly linesRemoved?: number
}

/** The Session's own changes in its workspace, without reading Git or writing a checkpoint. */
export interface WorkspaceSessionStatus {
  /**
   * Whether this deployment journals in-place turns at all. When `false` the
   * tree has no Session source and paints nothing.
   */
  readonly available: boolean
  /** Absolute workspace root the recorded paths are relative to. */
  readonly root?: string
  /** Every changed path, in path order. */
  readonly entries: readonly WorkspaceSessionChange[]
  /** The report hit the entry cap and the rest was dropped. */
  readonly truncated: boolean
}

/** How one file's diff is presented, or why it has none. */
export type WorkspaceGitDiffKind =
  /** A unified text patch is in `patch`. */
  | 'text'
  /** The file changed but its content is binary; `patch` is empty. */
  | 'binary'
  /** The file is untracked or newly added; every line counts as added. */
  | 'added'
  /** The file matches the last commit; `patch` is empty. */
  | 'unchanged'

/** One file's change against the last commit, as the viewer renders it. */
export interface WorkspaceGitDiff {
  /** Whether the workspace is a readable Git repository at all. */
  readonly available: boolean
  /** The workspace-relative path this diff describes. */
  readonly path: string
  /** How to present the diff, or why there is none. */
  readonly kind: WorkspaceGitDiffKind
  /**
   * The unified patch body (no `--color`, no `git` header prologue beyond the
   * usual `diff --git` block), or the whole current file for an `added` file,
   * or empty for `binary`/`unchanged`.
   */
  readonly patch: string
  /** Added line count across the hunks. */
  readonly added: number
  /** Removed line count across the hunks. */
  readonly removed: number
  /** The patch hit the byte cap and was cut; the counts cover only what is here. */
  readonly truncated: boolean
}

/** A staging mutation the Source Control view applies to a set of paths. */
export type WorkspaceGitApplyOp =
  /** Move the paths' changes into the index (`git add`). */
  | 'stage'
  /** Take the paths' changes back out of the index (`git restore --staged`). */
  | 'unstage'
  /** Throw away the paths' worktree changes (`git restore`; deletes an untracked file). */
  | 'discard'

/** Which way one synchronization with the upstream remote goes. */
export type WorkspaceGitSyncDirection =
  /** Send local commits to the upstream (`git push`). */
  | 'push'
  /** Bring upstream commits down (`git pull --ff-only`). */
  | 'pull'

/** The result of a commit: the new commit and git's own one-line summary. */
export interface WorkspaceGitCommit {
  /** The new commit's abbreviated hash. */
  readonly hash: string
  /** Git's summary line for the commit (branch, files, insertions). */
  readonly summary: string
}

/** The result of a push or pull: git's own summary of what moved. */
export interface WorkspaceGitSync {
  /** Git's human-readable summary of the transfer. */
  readonly summary: string
}

/** The current branch and its standing against its upstream. */
export interface WorkspaceGitBranch {
  /** Whether the workspace is a readable Git repository. */
  readonly available: boolean
  /** The current branch name, or absent when detached or before the first commit. */
  readonly name?: string
  /** The configured upstream (`origin/main`), or absent when none is set. */
  readonly upstream?: string
  /** Commits the branch is ahead of its upstream. */
  readonly ahead: number
  /** Commits the branch is behind its upstream. */
  readonly behind: number
}

/** One safety copy of uncommitted work. */
export interface WorkspaceGitBackup {
  /** The full ref name; pass it back to restore the copy. */
  readonly ref: string
  /** When the copy was taken, ISO 8601 UTC. */
  readonly takenAt: string
  /** How many files differ between the last commit and the copy. */
  readonly files: number
}

/** The safety copies of a workspace's repository, newest first. */
export interface WorkspaceGitBackups {
  /** Whether the workspace is a readable Git repository. */
  readonly available: boolean
  /** The copies; empty when none were taken yet. */
  readonly entries: readonly WorkspaceGitBackup[]
}

/** Where a restored safety copy was written. */
export interface WorkspaceGitRestore {
  /** The folder inside the workspace's repository holding the copy's files. */
  readonly directory: string
  /** How many files it holds. */
  readonly files: number
}

/** One real commit in topological history order, including its graph edges. */
export interface WorkspaceGitHistoryEntry {
  /** Full object id, also used for parent edges and detail requests. */
  readonly hash: string
  /** Full parent ids, in Git's first-parent order; empty for a root commit. */
  readonly parents: readonly string[]
  /** Author's display name. */
  readonly author: string
  /** Author's email recorded in the commit. */
  readonly email: string
  /** Author timestamp in ISO 8601 format. */
  readonly date: string
  /** Branches, tags, and HEAD decorations attached to this commit. */
  readonly refs: readonly string[]
  /** The commit's subject line. */
  readonly subject: string
}

/** One bounded page of history across local and remote branch references. */
export interface WorkspaceGitHistory {
  /** Whether the workspace is a readable Git repository. */
  readonly available: boolean
  /** Topologically ordered commits, newest descendants before their parents. */
  readonly entries: readonly WorkspaceGitHistoryEntry[]
  /** Offset for the next page; absent when the history is exhausted. */
  readonly nextOffset?: number
}

/** A file changed by a commit compared with its first parent, or the empty tree. */
export interface WorkspaceGitCommitFile {
  /** Repository-relative path. Renames are represented as delete/add pairs. */
  readonly path: string
  /** Git's name-status category. */
  readonly status: string
}

/** The selected commit's full message and bounded first-parent file changes. */
export interface WorkspaceGitCommitDetails {
  /** Full object id for the commit actually read. */
  readonly hash: string
  /** Complete commit message, including its body. */
  readonly message: string
  /** Changed paths against the first parent; root commits use an empty tree. */
  readonly files: readonly WorkspaceGitCommitFile[]
  /** Whether the configured entry cap dropped changed paths. */
  readonly truncated: boolean
}

declare module '@eddym06/traceagent-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The requested workspace is not inside a Git repository this Host can read. */
    'workspace-git/unavailable': { readonly path?: string }
    /** A `git` invocation failed for a reason other than "not a repository". */
    'workspace-git/failed': { readonly command: string }
    /** A commit was asked for with nothing staged to commit. */
    'workspace-git/nothing-to-commit': Record<string, never>
  }
}
