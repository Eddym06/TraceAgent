/**
 * Workspace Git service: status, diffs, commit history, and explicit source
 * control operations exposed as the `workspaceGit` Remote namespace.
 *
 * Read methods observe the repository; apply, commit, and sync perform the
 * user's explicit mutations. Git runs through `ctx.subprocess` in the Host's
 * readable filesystem. The service resolves the workspace through the shared
 * `workspaceFileScope` lookup that {@link https://npmjs.com/package/@eddym06/traceagent-api-workspace-files `workspaceFiles`}
 * registers, so both services agree on which directory a Session's paths belong
 * to without a second registration.
 *
 * A workspace that is not a Git repository, or that this Host cannot read (a
 * remote sandbox observed from the host), is not an error: `status` reports
 * `available: false` and the tree simply paints nothing.
 *
 * @module @eddym06/traceagent-api-workspace-git
 */

import type { Context } from '@eddym06/cordis'
import { createHash } from 'node:crypto'
import path from 'node:path'
import z from '@eddym06/schemastery'
import type {} from '@eddym06/traceagent-fs'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type {} from '@eddym06/traceagent-subprocess'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { countChangedLines } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { CheckpointManifest, CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import type { BranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { Remote, RemoteError, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { backupWorkspace, describeBackups, restoreBackup } from './backup.ts'
import { unifiedPatch } from '@eddym06/traceagent-util-unified-patch'
// The Session-scope lookup and its parameter type are owned by workspaceFiles;
// this service reuses that registration rather than declaring a second one.
import type { WorkspaceFileScope } from '@eddym06/traceagent-api-workspace-files'
import type {
  WorkspaceGitApplyOp,
  WorkspaceGitBranch,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
  WorkspaceGitDiffKind,
  WorkspaceGitEntry,
  WorkspaceGitStatus,
  WorkspaceGitStatusKind,
  WorkspaceGitSync,
  WorkspaceGitSyncDirection,
  WorkspaceGitHistory,
  WorkspaceGitHistoryEntry,
  WorkspaceGitCommitDetails,
  WorkspaceGitBackups,
  WorkspaceGitRestore,
  WorkspaceSessionChange,
  WorkspaceSessionStatus,
} from './types.ts'

export type * from './types.ts'

declare module '@eddym06/cordis' {
  interface Context {
    /** Host owner of the `workspaceGit` Remote namespace. */
    workspaceGit: WorkspaceGit
    /**
     * Host journal of in-place turn changes, provided by the session checkpoint
     * policy. Read through {@link WorkspaceGit.sessionStatus}; absence means this
     * deployment journals nothing and the Session source reports unavailable.
     */
    workspaceChangeJournal: ChangeJournal
    /**
     * Optional checkpoint store exposed by the session checkpoint policy. Read
     * through {@link WorkspaceGit.sessionStatus} to compare an isolated
     * workspace copy with the baseline its first turn captured.
     */
    workspaceCheckpointStore: CheckpointStore
    /** Optional registry of isolated per-session workspace copies. */
    workspaceBranchViews?: BranchViewRegistry
  }
}

/**
 * The bytes one path held before the Session's first change, and whether the
 * path existed at all.
 */
interface SessionBaselineEntry {
  /** Workspace-relative path, with `/` separators. */
  readonly path: string
  /** Whether the path existed before the Session first changed it. */
  readonly existedBefore: boolean
  /** Digest the baseline recorded; absent leaves the path uncomparable. */
  readonly beforeHash?: string
}

/**
 * Where one Session's comparison reads its two sides.
 *
 * Alternating reads through this record keeps `sessionStatus` and
 * `sessionDiff` on one rule: `root` holds the bytes as they are now, `entries`
 * names every path the Session may have changed, and `readBefore` returns the
 * baseline bytes that path held.
 */
interface SessionChangeSource {
  /** Absolute root whose files describe the Session's current state. */
  readonly root: string
  /** Baseline entries keyed by workspace-relative path. */
  readonly entries: ReadonlyMap<string, SessionBaselineEntry>
  /**
   * Read one path's baseline bytes.
   * @param entry - the path's baseline entry.
   * @returns the bytes, or `undefined` when the baseline cannot supply them.
   */
  readonly readBefore: (entry: SessionBaselineEntry) => Promise<Uint8Array | undefined>
}

/** Deployment caps on one status report or one diff; every field defaults. */
export interface Config {
  /** Largest number of status entries returned; the rest is dropped and reported cut. */
  readonly maxEntries?: number
  /** Inclusive byte cap on one status invocation's stdout. */
  readonly maxStatusBytes?: number
  /** Inclusive byte cap on one diff invocation's stdout; a larger diff is cut and reported truncated. */
  readonly maxDiffBytes?: number
  /**
   * Largest current file the Session change source reads to compare with the
   * journal's prior bytes; a larger file is reported by neither source rather
   * than by a guess.
   */
  readonly maxSessionReadBytes?: number
  /**
   * Unchanged lines shown around each change in a diff; omission shows whole files, so a
   * reviewer reads every edit in the file it was made in.
   */
  readonly diffContextLines?: number
  /** Number of commits per history page. */
  readonly historyPageSize?: number
  /** Maximum number of directories inspected when the workspace wraps a Git repository. */
  readonly maxDiscoveryDirectories?: number
  /** TERM-to-KILL grace for each `git` invocation. */
  readonly graceMs?: number
  /**
   * Minutes between safety copies of uncommitted work in the repositories this Host has looked at. 0, the default,
   * leaves them off: undo of an agent's edits runs on the checkpoint store, and a copy is a commit in the
   * user's own repository, so it is an opt-in extra.
   */
  readonly backupMinutes?: number
  /** How many safety copies each repository keeps. */
  readonly backupsKept?: number
}

/** Resolved configuration after schemastery has applied every default. */
type ResolvedConfig = Required<Config>

interface ResolvedRepo {
  /** Repository root used as the working directory for every Git command. */
  readonly root: string
  /** Canonical repository root reported by Git. */
  readonly top: string
  /** Prefix from a nested repository into the selected workspace, if any. */
  readonly workspacePrefix: string
  /** Prefix from a selected subdirectory to the repository root, if any. */
  readonly repoPrefix: string
}

interface RepoRead {
  readonly signal: AbortSignal
  readonly promise: Promise<ResolvedRepo | undefined>
}

/** `git` exits non-zero for a tree it cannot describe; that is unavailability, not failure. */
function isGitUnavailable(message: string): boolean {
  const signals = [
    'not a git repository', 'not found on PATH', 'not an executable file',
    'not a working tree', 'does not have a commit checked out',
  ]
  return new RegExp(signals.join('|'), 'i').test(message)
}

function samePath(left: string, right: string): boolean {
  return path.relative(path.resolve(left), path.resolve(right)) === ''
}

/** Content identity of one file version, so two paths compare without holding both bytes twice. */
function contentKey(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isNotRepository(message: string): boolean {
  return /not a git repository|not a working tree|does not have a commit checked out/i.test(message)
}

const DISCOVERY_SKIP = new Set(['.git', 'node_modules', '.pnpm', 'vendor', 'dist', 'build', 'coverage', '.cache', '.next', 'target', 'out', '.venv'])

/**
 * Directories an isolated copy never holds, so walking one skips them.
 *
 * The copy and the checkpoint capture that baselines it both drop
 * version-control metadata and `node_modules`.
 */
const COPY_SKIP = new Set(['.git', '.hg', '.svn', 'node_modules'])

/**
 * Collapse a porcelain `XY` pair to the single category the tree colours by.
 * @param index - the index (staged) column, a single character; a space is clean.
 * @param worktree - the worktree column, a single character; a space is clean.
 * @returns the collapsed status kind.
 */
export function classifyStatus(index: string, worktree: string): WorkspaceGitStatusKind {
  if (index === '?' && worktree === '?') return 'untracked'
  // Any unmerged combination git reports as a conflict: DD, AU, UD, UA, DU, AA, UU.
  if (index === 'U' || worktree === 'U' || (index === 'A' && worktree === 'A') || (index === 'D' && worktree === 'D')) {
    return 'conflicted'
  }
  if (index === 'R' || worktree === 'R' || index === 'C' || worktree === 'C') return 'renamed'
  if (index === 'A' || worktree === 'A') return 'added'
  if (index === 'D' || worktree === 'D') return 'deleted'
  return 'modified'
}

/**
 * Parse `git status --porcelain=v1 -z` output into entries.
 *
 * Records are NUL-separated. A rename or copy record is followed by a second
 * NUL-separated token, the original path, so the parser consumes two tokens for
 * an `R`/`C` in either column and one for everything else.
 * @param output - the raw `-z` stdout.
 * @param cap - the largest number of entries to keep.
 * @returns the parsed entries and whether the cap dropped any.
 */
export function parsePorcelain(output: string, cap: number): { entries: WorkspaceGitEntry[]; truncated: boolean } {
  const tokens = output.split('\0')
  const entries: WorkspaceGitEntry[] = []
  let truncated = false
  let cursor = 0
  while (cursor < tokens.length) {
    const record = tokens[cursor]
    cursor += 1
    // A trailing empty token after the final NUL, and any stray blank, are not records.
    if (record === undefined || record.length < 4) continue
    const index = record.charAt(0)
    const worktree = record.charAt(1)
    const path = record.slice(3)
    const renameOrCopy = index === 'R' || index === 'C' || worktree === 'R' || worktree === 'C'
    let from: string | undefined
    if (renameOrCopy) {
      from = tokens[cursor]
      cursor += 1
    }
    if (entries.length >= cap) {
      truncated = true
      break
    }
    entries.push({
      path,
      kind: classifyStatus(index, worktree),
      staged: index !== ' ' && index !== '?',
      index,
      worktree,
      ...from === undefined ? {} : { from },
    })
  }
  return { entries, truncated }
}

/**
 * Count added (`+`) and removed (`-`) lines in a unified patch, ignoring the
 * `+++`/`---` file headers.
 * @param patch - the unified diff text.
 * @returns the added and removed line counts across every hunk.
 */
export function countPatchLines(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
  }
  return { added, removed }
}

/** Host Remote for Git detection and explicit source-control operations. */
export class WorkspaceGit extends TypertRemoteService {
  // Only fs and subprocess are needed at runtime: the `workspaceFileScope`
  // lookup this service's wire parameters resolve through is registered by the
  // separately mounted `workspaceFiles`, not here, so neither `typert` nor
  // `sessions` is injected.
  static inject = ['fs', 'subprocess']

  static Config: z<Config> = z.object({
    maxEntries: z.number().step(1).min(1).default(5000),
    maxStatusBytes: z.number().step(1).min(1).default(4 * 1024 * 1024),
    maxDiffBytes: z.number().step(1).min(1).default(2 * 1024 * 1024),
    maxSessionReadBytes: z.number().step(1).min(1).default(4 * 1024 * 1024),
    diffContextLines: z.number().step(1).min(0).default(1_000_000),
    historyPageSize: z.number().step(1).min(1).max(500).default(50),
    maxDiscoveryDirectories: z.number().step(1).min(1).max(10_000).default(512),
    graceMs: z.number().step(1).min(1).default(5000),
    backupMinutes: z.number().step(1).min(0).default(0),
    backupsKept: z.number().step(1).min(1).max(200).default(20),
  })

  /**
   * @param ctx - Host context carrying the filesystem and the subprocess seam.
   * @param config - deployment caps on one status report or one diff.
   */
  private readonly config: ResolvedConfig
  private readonly repoReads = new Map<string, RepoRead>()
  /** Repository tops this Host has resolved for a workspace; the safety copies cover these. */
  private readonly watchedTops = new Set<string>()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'workspaceGit')
    // schemastery has filled every default by the time the plugin constructs.
    this.config = config as ResolvedConfig
    if (this.config.backupMinutes > 0) {
      ctx.effect(() => {
        const timer = setInterval(() => { void this.backUpUncommittedWork() }, this.config.backupMinutes * 60_000)
        timer.unref()
        return () => { clearInterval(timer) }
      }, 'workspace-git: safety copies of uncommitted work')
    }
  }

  /** Snapshot each watched repository that holds changes found nowhere else; a failure in one never stops the rest. */
  private async backUpUncommittedWork(): Promise<void> {
    for (const top of [...this.watchedTops]) {
      try {
        await backupWorkspace(top, this.config.backupsKept)
      } catch {
        // A repository mid-rebase, locked, or no longer there is simply tried again next time.
      }
    }
  }

  /**
   * Report every path that differs from the last commit inside the Session's workspace.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller cancellation.
   * @returns the status, or `available: false` when the workspace is not a readable repository.
   */
  @Remote
  async status(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<WorkspaceGitStatus> {
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) return { available: false, entries: [], truncated: false }
    try {
      const output = await this.runGit(
        repo.root,
        ['status', '--porcelain=v1', '-z', '--untracked-files=all',
          ...(repo.repoPrefix === '' ? [] : ['--', repo.repoPrefix])],
        this.config.maxStatusBytes,
        signal,
      )
      const parsed = parsePorcelain(output.stdout, this.config.maxEntries)
      const entries = parsed.entries.flatMap((entry) => {
        const path = this.toWorkspacePath(repo, entry.path)
        if (path === undefined) return []
        const from = entry.from === undefined ? undefined : this.toWorkspacePath(repo, entry.from)
        return [{ ...entry, path, ...(from === undefined ? {} : { from }) }]
      })
      return { available: true, root: repo.top, entries, truncated: parsed.truncated || output.truncated }
    } catch (error: unknown) {
      if (error instanceof Error && isGitUnavailable(error.message)) return { available: false, entries: [], truncated: false }
      throw new RemoteError('workspace-git/failed', gitFailureMessage(error), { command: 'status' })
    }
  }

  /**
   * Read one topologically ordered page across all branch references and HEAD.
   * @param workspaceFileScope - Session workspace resolved by the gateway.
   * @param offset - zero-based history offset; pagination is a fresh Git observation.
   * @param signal - caller cancellation.
   * @returns a page and the next offset, or an unavailable workspace.
   */
  @Remote
  async history(workspaceFileScope: WorkspaceFileScope, offset: number, signal: AbortSignal): Promise<WorkspaceGitHistory> {
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new RemoteError('gateway/bad-request', 'history offset must be a non-negative safe integer', {})
    }
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) return { available: false, entries: [] }
    try {
      const output = await this.runGit(repo.root, [
        // The safety copies are the app's own bookkeeping, not part of the user's history.
        'log', '--exclude=refs/traceagent/*', '--all', '--topo-order', '--no-color', '--no-show-signature', '-z',
        '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s',
        `--skip=${offset}`, `--max-count=${this.config.historyPageSize + 1}`,
      ], this.config.maxStatusBytes, signal)
      if (output.truncated) throw new Error('Git history exceeds the configured byte cap; reduce historyPageSize')
      const fields = output.stdout.split('\0')
      const entries: WorkspaceGitHistoryEntry[] = []
      for (let i = 0; i + 6 < fields.length; i += 7) {
        const [hash = '', parents = '', author = '', email = '', date = '', refs = '', subject = ''] = fields.slice(i, i + 7)
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(hash)) throw new Error('Git returned an incomplete history record')
        entries.push({ hash, parents: parents.split(' ').filter(Boolean), author, email, date,
          refs: refs.split(', ').filter(Boolean), subject })
      }
      const more = entries.length > this.config.historyPageSize
      return { available: true, entries: entries.slice(0, this.config.historyPageSize),
        ...(more ? { nextOffset: offset + this.config.historyPageSize } : {}) }
    } catch (error: unknown) {
      throw new RemoteError('workspace-git/failed', gitFailureMessage(error), { command: 'history' })
    }
  }

  /**
   * Read a commit's full message and changed paths without modifying the repository.
   * @param workspaceFileScope - Session workspace resolved by the gateway.
   * @param hash - full commit object id, never an arbitrary revision expression.
   * @param signal - caller cancellation.
   * @returns the commit message and changes relative to its first parent.
   */
  @Remote
  async commitDetails(workspaceFileScope: WorkspaceFileScope, hash: string, signal: AbortSignal): Promise<WorkspaceGitCommitDetails> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(hash)) throw new RemoteError('gateway/bad-request', 'a full commit object id is required', {})
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) throw new RemoteError('workspace-git/unavailable', 'workspace is not a readable Git repository', {})
    const root = repo.root
    try {
      const info = await this.runGit(root, ['show', '-s', '--no-show-signature', '--format=%B%x00%P', `${hash}^{commit}`, '--'], this.config.maxDiffBytes, signal)
      if (info.truncated) throw new Error('Commit message exceeds the configured byte cap')
      const [message = '', parents = ''] = info.stdout.split('\0')
      const firstParent = parents.trim().split(' ')[0]
      const args = firstParent
        ? ['diff', '--name-status', '--no-renames', '-z', firstParent, hash, '--']
        : ['diff-tree', '--root', '--no-commit-id', '--name-status', '--no-renames', '-r', '-z', hash, '--']
      const output = await this.runGit(root, args, this.config.maxStatusBytes, signal)
      if (output.truncated) throw new Error('Commit file list exceeds the configured byte cap')
      const tokens = output.stdout.split('\0')
      const files: { status: string; path: string }[] = []
      for (let i = 0; i + 1 < tokens.length; i += 2) {
        const [status = '', path = ''] = tokens.slice(i, i + 2)
        const workspacePath = this.toWorkspacePath(repo, path)
        if (workspacePath !== undefined) files.push({ status, path: workspacePath })
      }
      return { hash, message: message.trimEnd(), files: files.slice(0, this.config.maxEntries),
        truncated: files.length > this.config.maxEntries }
    } catch (error: unknown) {
      throw new RemoteError('workspace-git/failed', gitFailureMessage(error), { command: 'commitDetails' })
    }
  }

  /**
   * Show one workspace file's change against the last commit.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - workspace-relative path (as `status` reports it).
   * @param signal - caller cancellation.
   * @returns the unified patch and its line counts, or the reason it has none.
   */
  @Remote
  async diff(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceGitDiff> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'path is required', {})
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) throw new RemoteError('workspace-git/unavailable', 'workspace is not a readable Git repository', { path })
    const root = repo.root
    const gitPath = this.toGitPath(repo, path)
    try {
      // Working tree against the last commit, covering staged and unstaged alike;
      // `--` fences the path so a name that looks like a revision is still a path.
      // A repository with no commit yet has no HEAD to diff against; that reads
      // the same as "no tracked change" and falls through to the untracked check.
      const tracked = await this.runGit(
        root,
        ['diff', '--no-color', `-U${String(this.config.diffContextLines)}`, 'HEAD', '--', gitPath],
        this.config.maxDiffBytes,
        signal,
      ).catch((error: unknown) => {
        if (error instanceof GitExit && isNoHead(error.message)) return { stdout: '', truncated: false }
        throw error
      })
      if (tracked.stdout.trim() !== '') return this.presentPatch(path, tracked)
      // Nothing from HEAD-diff means either unchanged, or untracked (git diff
      // ignores untracked paths). Ask status which of the two it is.
      const kind = await this.pathKind(root, gitPath, signal)
      if (kind === 'untracked') {
        const added = await this.runGit(
          root,
          ['diff', '--no-color', `-U${String(this.config.diffContextLines)}`, '--no-index', '--', nullDevice(), gitPath],
          this.config.maxDiffBytes,
          signal,
        ).catch((error: unknown) => {
          // `git diff --no-index` exits 1 when the files differ; that is the
          // normal, non-error case here, and its stdout is the patch we want. A
          // non-exit failure (e.g. spawn error) is a defensive rethrow.
          /* v8 ignore start -- the non-exit-error rethrow arm is not deterministically reachable. */
          if (error instanceof GitExit) return error.output
          throw error
          /* v8 ignore stop */
        })
        const counts = countPatchLines(added.stdout)
        return { available: true, path, kind: 'added', patch: added.stdout, ...counts, truncated: added.truncated }
      }
      return { available: true, path, kind: 'unchanged', patch: '', added: 0, removed: 0, truncated: false }
    } catch (error: unknown) {
      if (error instanceof Error && isGitUnavailable(error.message)) {
        throw new RemoteError('workspace-git/unavailable', error.message, { path })
      }
      throw new RemoteError('workspace-git/failed', gitFailureMessage(error), { command: 'diff' })
    }
  }

  /**
   * Report the paths this Session's own turns changed in its workspace.
   *
   * An isolated Session copy answers from its own files: the earliest baseline
   * its turns captured holds the bytes from before the Session started, and the
   * copy holds them now, so the report keeps the same added/modified/deleted
   * vocabulary the tree paints for Git — including a rename only when one
   * removed and one added path carry byte-identical content. An in-place Session
   * answers from the journal, which recorded the bytes a path held before the
   * turn that first touched it. Nothing here writes: no checkpoint, no manifest,
   * no temporary file.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller cancellation.
   * @returns the Session's changes, or `available: false` when this deployment describes none.
   */
  @Remote
  async sessionStatus(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<WorkspaceSessionStatus> {
    const source = await this.sessionChangeSource(workspaceFileScope)
    if (source === undefined) return { available: false, entries: [], truncated: false }
    const changes = await this.collectSessionChanges(source, signal)
    const entries = changes.slice(0, this.config.maxEntries)
    return {
      available: true,
      root: workspaceFileScope.workspaceRoot,
      entries,
      truncated: changes.length > entries.length,
    }
  }

  /**
   * Show one path's change as the Session's turns left it.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - workspace-relative path (as `sessionStatus` reports it).
   * @param signal - caller cancellation.
   * @returns the unified patch and its line counts, or the reason it has none.
   */
  @Remote
  async sessionDiff(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceGitDiff> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'path is required', {})
    const unchanged: WorkspaceGitDiff = { available: true, path, kind: 'unchanged', patch: '', added: 0, removed: 0, truncated: false }
    const source = await this.sessionChangeSource(workspaceFileScope)
    if (source === undefined) return { ...unchanged, available: false }
    const entry = source.entries.get(path)
    if (entry === undefined) return unchanged
    const sides = await this.sessionSides(source, entry, signal)
    if (sides === undefined) return unchanged
    const { before, after } = sides
    if (before === undefined && after === undefined) return unchanged
    const kind: WorkspaceGitDiffKind = before === undefined ? 'added' : 'text'
    if (before?.includes(0) === true || after?.includes(0) === true) {
      return { available: true, path, kind: 'binary', patch: '', added: 0, removed: 0, truncated: false }
    }
    const patch = unifiedPatch(
      path,
      before === undefined ? undefined : Buffer.from(before).toString('utf8'),
      after === undefined ? undefined : Buffer.from(after).toString('utf8'),
      this.config.diffContextLines,
    )
    if (patch === undefined) return { available: true, path, kind, patch: '', added: 0, removed: 0, truncated: true }
    const capped = this.capPatch(patch)
    return { available: true, path, kind, patch: capped.patch, ...countPatchLines(capped.patch), truncated: capped.truncated }
  }

  /**
   * Apply one staging mutation to a set of workspace-relative paths, and report
   * the status the mutation left behind so the caller repaints in one round trip.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param op - stage, unstage, or discard.
   * @param paths - the workspace-relative paths to act on; at least one.
   * @param signal - caller cancellation.
   * @returns the workspace status after the mutation.
   */
  @Remote
  async apply(
    workspaceFileScope: WorkspaceFileScope, op: WorkspaceGitApplyOp, paths: readonly string[], signal: AbortSignal,
  ): Promise<WorkspaceGitStatus> {
    if (paths.length === 0) throw new RemoteError('gateway/bad-request', 'paths is required', {})
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) throw new RemoteError('workspace-git/unavailable', 'workspace is not a readable Git repository', {})
    const root = repo.root
    const gitPaths = paths.map(path => this.toGitPath(repo, path))
    if (op === 'stage') {
      await this.mutate(root, ['add', '--', ...gitPaths], 'stage', signal)
    } else if (op === 'unstage') {
      await this.mutate(root, ['restore', '--staged', '--', ...gitPaths], 'unstage', signal)
    } else {
      // discard: revert each tracked path's index/worktree change to HEAD, then
      // remove any untracked paths. `git restore` aborts the whole batch if any
      // one pathspec matches nothing tracked, so it runs per path — a pathspec
      // that matches nothing is the untracked case, cleaned below, not a failure.
      for (const path of gitPaths) {
        const restored = await this.capture(root, ['restore', '--staged', '--worktree', '--source=HEAD', '--', path], this.config.maxStatusBytes, signal)
        if (restored.exitCode !== 0 && !/did not match|pathspec/i.test(restored.stderr)) {
          throw new RemoteError('workspace-git/failed', summarize(restored), { command: 'discard' })
        }
      }
      await this.mutate(root, ['clean', '-f', '-q', '--', ...gitPaths], 'discard', signal)
    }
    return this.status(workspaceFileScope, signal)
  }

  /**
   * Commit the staged changes with a message.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param message - the commit message; must be non-blank.
   * @param signal - caller cancellation.
   * @returns the new commit's short hash and git's summary line.
   */
  @Remote
  async commit(workspaceFileScope: WorkspaceFileScope, message: string, signal: AbortSignal): Promise<WorkspaceGitCommit> {
    if (message.trim().length === 0) throw new RemoteError('gateway/bad-request', 'a commit message is required', {})
    const root = await this.repoRootOrThrow(workspaceFileScope, signal)
    const run = await this.capture(root, ['commit', '-m', message], this.config.maxStatusBytes, signal)
    if (run.exitCode !== 0) {
      if (/nothing to commit|no changes added|nothing added to commit/i.test(`${run.stdout}${run.stderr}`)) {
        throw new RemoteError('workspace-git/nothing-to-commit', 'nothing staged to commit', {})
      }
      throw new RemoteError('workspace-git/failed', summarize(run), { command: 'commit' })
    }
    const head = await this.capture(root, ['rev-parse', '--short', 'HEAD'], this.config.maxStatusBytes, signal)
    return { hash: head.stdout.trim(), summary: run.stdout.trim() }
  }

  /**
   * Synchronize the current branch with its upstream.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param direction - push local commits, or pull upstream ones (fast-forward only).
   * @param signal - caller cancellation.
   * @returns git's own summary of the transfer.
   */
  @Remote
  async sync(workspaceFileScope: WorkspaceFileScope, direction: WorkspaceGitSyncDirection, signal: AbortSignal): Promise<WorkspaceGitSync> {
    const root = await this.repoRootOrThrow(workspaceFileScope, signal)
    const args = direction === 'push' ? ['push'] : ['pull', '--ff-only']
    const run = await this.capture(root, args, this.config.maxStatusBytes, signal)
    if (run.exitCode !== 0) throw new RemoteError('workspace-git/failed', summarize(run), { command: direction })
    return { summary: summarize(run) }
  }

  /**
   * The current branch and its standing against its upstream.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller cancellation.
   * @returns the branch name, upstream, and ahead/behind counts, or `available:false`.
   */
  @Remote
  async branch(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<WorkspaceGitBranch> {
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) return { available: false, ahead: 0, behind: 0 }
    const root = repo.root
    // symbolic-ref names the branch even before the first commit, and fails on a
    // detached HEAD — exactly the two cases where there is no branch to show.
    const head = await this.capture(root, ['symbolic-ref', '--short', 'HEAD'], this.config.maxStatusBytes, signal)
    const name = head.exitCode === 0 ? head.stdout.trim() : undefined
    const up = await this.capture(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], this.config.maxStatusBytes, signal)
    const upstream = up.exitCode === 0 ? up.stdout.trim() : undefined
    let ahead = 0
    let behind = 0
    if (upstream !== undefined) {
      const counts = await this.capture(root, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], this.config.maxStatusBytes, signal)
      const [left, right] = counts.stdout.trim().split(/\s+/)
      behind = Number(left) || 0
      ahead = Number(right) || 0
    }
    return { available: true, ahead, behind, ...name === undefined ? {} : { name }, ...upstream === undefined ? {} : { upstream } }
  }

  /**
   * The safety copies taken of the workspace's uncommitted work, newest first.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param signal - caller cancellation.
   * @returns the copies, or `available:false` when the workspace is not a readable repository.
   */
  @Remote
  async backups(workspaceFileScope: WorkspaceFileScope, signal: AbortSignal): Promise<WorkspaceGitBackups> {
    const repo = await this.resolveRepo(workspaceFileScope, signal)
    if (repo === undefined) return { available: false, entries: [] }
    return { available: true, entries: await describeBackups(repo.top) }
  }

  /**
   * Write one safety copy's files into a new folder inside the repository. Nothing else is touched.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param ref - a ref returned by the backups listing.
   * @param signal - caller cancellation.
   * @returns the folder and how many files it holds.
   */
  @Remote
  async restoreBackup(workspaceFileScope: WorkspaceFileScope, ref: string, signal: AbortSignal): Promise<WorkspaceGitRestore> {
    const root = await this.repoRootOrThrow(workspaceFileScope, signal)
    try {
      return await restoreBackup(root, ref)
    } catch (error) {
      throw new RemoteError('workspace-git/failed', error instanceof Error ? error.message : String(error), { command: 'restoreBackup' })
    }
  }

  /** Present a settled `git diff` as the wire diff, classifying a binary change. */
  private presentPatch(path: string, run: GitRun): WorkspaceGitDiff {
    const kind: WorkspaceGitDiffKind = /^Binary files .* differ$/m.test(run.stdout) ? 'binary' : 'text'
    const counts = kind === 'binary' ? { added: 0, removed: 0 } : countPatchLines(run.stdout)
    return { available: true, path, kind, patch: kind === 'binary' ? '' : run.stdout, ...counts, truncated: run.truncated }
  }

  /**
   * The oldest baseline per path for this Session, in this workspace.
   *
   * Only turns recorded against the Session's own workspace root speak for it,
   * and the first turn that touched a path holds the bytes from before the
   * Session's first change — the baseline the tree compares against.
   * @param workspaceFileScope - Session identity and workspace root.
   * @param journal - the host change journal.
   * @returns one entry per path, keyed by workspace-relative path.
   */
  private async baselineEntries(
    workspaceFileScope: WorkspaceFileScope,
    journal: ChangeJournal,
  ): Promise<Map<string, SessionBaselineEntry>> {
    const records = [...await journal.list(workspaceFileScope.sessionId)]
      .sort((left, right) => left.turn - right.turn)
    const baseline = new Map<string, SessionBaselineEntry>()
    for (const record of records) {
      if (!samePath(record.root, workspaceFileScope.workspaceRoot)) continue
      for (const entry of record.entries) {
        if (!baseline.has(entry.path)) baseline.set(entry.path, entry)
      }
    }
    return baseline
  }

  /**
   * Resolve the two sides one Session's change report compares.
   *
   * A live isolated copy answers from its own files. Without one — never
   * isolated, or already applied and dropped — the in-place journal answers,
   * and with neither this deployment describes no Session changes at all.
   * @param workspaceFileScope - Session identity and workspace root.
   * @returns the source to compare, or `undefined` when nothing can describe the Session.
   */
  private async sessionChangeSource(
    workspaceFileScope: WorkspaceFileScope,
  ): Promise<SessionChangeSource | undefined> {
    const isolated = await this.isolatedChangeSource(workspaceFileScope)
    if (isolated !== undefined) return isolated
    const journal = this.ctx.get('workspaceChangeJournal')
    if (journal === undefined) return undefined
    return {
      root: workspaceFileScope.workspaceRoot,
      entries: await this.baselineEntries(workspaceFileScope, journal),
      // A prior capture that hit a journal limit leaves no bytes: the path is
      // reported by nothing rather than by a guess.
      readBefore: async entry => entry.beforeHash === undefined
        ? undefined
        : await journal.readBlob(workspaceFileScope.sessionId, entry.beforeHash),
    }
  }

  /**
   * The Session's isolated workspace copy as a change source, while it exists.
   *
   * The copy holds the bytes the Session's turns produced and its earliest
   * captured baseline holds the ones the original workspace had, so comparing
   * them reports what the turns changed without touching either tree.
   * @param workspaceFileScope - Session identity and workspace root.
   * @returns the source, or `undefined` when this Session has no copy to compare.
   */
  private async isolatedChangeSource(
    workspaceFileScope: WorkspaceFileScope,
  ): Promise<SessionChangeSource | undefined> {
    const store = this.ctx.get('workspaceCheckpointStore')
    if (store === undefined) return undefined
    const root = await this.isolatedRoot(workspaceFileScope)
    if (root === undefined) return undefined
    const entries = await this.isolatedBaseline(workspaceFileScope, store, root)
    if (entries === undefined) return undefined
    // A baseline only names paths that existed before the first turn, so the
    // copy also names what the Session created.
    for (const path of await this.livePaths(root, AbortSignal.timeout(30_000))) {
      if (!entries.has(path)) entries.set(path, { path, existedBefore: false })
    }
    return {
      root,
      entries,
      readBefore: async entry => entry.beforeHash === undefined ? undefined : await store.blob(entry.beforeHash),
    }
  }

  /**
   * Resolve the Session's isolated copy without changing its logical workspace.
   * @param workspaceFileScope - Session identity and workspace root.
   * @returns the copy's absolute root, or `undefined` when no copy describes this workspace.
   */
  private async isolatedRoot(workspaceFileScope: WorkspaceFileScope): Promise<string | undefined> {
    try {
      return await resolveBranchWorkspaceRoot(
        this.ctx.get('workspaceBranchViews'), workspaceFileScope.sessionId, workspaceFileScope.workspaceRoot,
      )
    } catch {
      // A copy recorded against another logical root no longer describes this
      // workspace, so the journal's answer stands instead of an error.
      return undefined
    }
  }

  /**
   * The oldest baseline per path captured for one isolated copy.
   * @param workspaceFileScope - Session identity and workspace root.
   * @param store - the host checkpoint store.
   * @param root - absolute root of the Session's copy.
   * @returns one entry per path, or `undefined` when no turn captured this copy.
   */
  private async isolatedBaseline(
    workspaceFileScope: WorkspaceFileScope,
    store: CheckpointStore,
    root: string,
  ): Promise<Map<string, SessionBaselineEntry> | undefined> {
    const manifests: CheckpointManifest[] = [...await store.list(String(workspaceFileScope.sessionId))]
      .filter(manifest => manifest.roots.some(captured => samePath(captured.root, root)))
      .sort((left, right) => left.capturedAt - right.capturedAt)
    const oldest = manifests[0]
    if (oldest === undefined) return undefined
    const baseline = new Map<string, SessionBaselineEntry>()
    for (const manifest of manifests) {
      for (const captured of manifest.roots) {
        if (!samePath(captured.root, root)) continue
        for (const entry of captured.entries) {
          if (entry.kind !== 'file' || baseline.has(entry.path)) continue
          baseline.set(entry.path, {
            path: entry.path,
            existedBefore: true,
            ...entry.hash === undefined ? {} : { beforeHash: entry.hash },
          })
        }
      }
    }
    return baseline
  }

  /**
   * Every file path under an isolated copy, relative to it.
   *
   * The isolation policy only copies a workspace inside its file and byte
   * limits, and the copy never holds version-control metadata or `node_modules`,
   * so the walk is bounded by the copy itself.
   * @param root - absolute root of the copy.
   * @param signal - caller cancellation.
   * @returns every regular file's path, with `/` separators, in path order.
   */
  private async livePaths(root: string, signal: AbortSignal): Promise<readonly string[]> {
    const paths: string[] = []
    const pending: string[] = ['']
    while (pending.length > 0) {
      const relative = pending.shift() as string
      const target = await this.ctx.fs.resolve(relative === '' ? '.' : relative, { cwd: root, signal })
      for (const entry of await this.ctx.fs.listDir(target, signal)) {
        if (entry.type === 'directory' && !COPY_SKIP.has(entry.name)) {
          pending.push(relative === '' ? entry.name : `${relative}/${entry.name}`)
        } else if (entry.type === 'file') {
          paths.push(relative === '' ? entry.name : `${relative}/${entry.name}`)
        }
      }
    }
    return paths.sort((left, right) => left.localeCompare(right, 'en'))
  }

  /**
   * Read both sides of one path: the bytes the baseline kept and the file as it is now.
   * @param source - the two sides the report compares.
   * @param entry - the path's baseline entry.
   * @param signal - caller cancellation.
   * @returns both sides, or `undefined` when a side cannot be compared.
   */
  private async sessionSides(
    source: SessionChangeSource,
    entry: SessionBaselineEntry,
    signal: AbortSignal,
  ): Promise<{ before?: Uint8Array; after?: Uint8Array } | undefined> {
    if (signal.aborted) return undefined
    let before: Uint8Array | undefined
    if (entry.existedBefore) {
      before = await source.readBefore(entry)
      if (before === undefined) return undefined
    }
    const current = await this.workspaceFileState(source.root, entry.path)
    if (current.kind === 'unreadable') return undefined
    const after = current.kind === 'file' ? current.bytes : undefined
    return { ...before === undefined ? {} : { before }, ...after === undefined ? {} : { after } }
  }

  /**
   * Read one workspace file's current bytes.
   * @param root - absolute workspace root.
   * @param path - workspace-relative path.
   * @returns the file's bytes, that it is absent, or that it cannot be compared.
   */
  private async workspaceFileState(
    root: string,
    path: string,
  ): Promise<{ kind: 'absent' } | { kind: 'file'; bytes: Uint8Array } | { kind: 'unreadable' }> {
    try {
      const target = await this.ctx.fs.resolve(path, { cwd: root })
      const info = await this.ctx.fs.stat(target)
      if (info === undefined) return { kind: 'absent' }
      // A directory or a symlink is not a file this source can compare; the
      // journal recorded paths, and reporting a guess for them would mislead.
      if (info.type !== 'file') return { kind: 'unreadable' }
      // A file past the cap fails inside the read (`FS_TOO_LARGE`), which the
      // catch below turns into the same uncomparable answer.
      return { kind: 'file', bytes: await this.ctx.fs.readBytes(target, undefined, this.config.maxSessionReadBytes) }
    } catch {
      // A stat or read the host refuses (permission, a vanished file, a remote
      // world this host cannot read) leaves the path uncompared, not absent.
      return { kind: 'unreadable' }
    }
  }

  /**
   * Compare every baseline path with the file as it is now.
   * @param source - the two sides the report compares.
   * @param signal - caller cancellation.
   * @returns the Session's changes in path order.
   */
  private async collectSessionChanges(
    source: SessionChangeSource,
    signal: AbortSignal,
  ): Promise<WorkspaceSessionChange[]> {
    const measured: { readonly path: string; readonly before?: Uint8Array; readonly after?: Uint8Array }[] = []
    for (const [path, entry] of [...source.entries.entries()].sort(([left], [right]) => left.localeCompare(right, 'en'))) {
      const sides = await this.sessionSides(source, entry, signal)
      if (sides === undefined) continue
      const { before, after } = sides
      if (before === undefined && after === undefined) continue
      // A path the Session changed and then returned to its original bytes is clean.
      if (before !== undefined && after !== undefined && contentKey(before) === contentKey(after)) continue
      measured.push({ path, ...sides })
    }
    // A rename is one removed path and one added path with identical content,
    // unique on both sides — the same rule the checkpoint diff applies.
    const removedByContent = new Map<string, string[]>()
    const addedByContent = new Map<string, string[]>()
    for (const item of measured) {
      if (item.before !== undefined && item.after === undefined) {
        removedByContent.set(contentKey(item.before), [...(removedByContent.get(contentKey(item.before)) ?? []), item.path])
      }
      if (item.before === undefined && item.after !== undefined) {
        addedByContent.set(contentKey(item.after), [...(addedByContent.get(contentKey(item.after)) ?? []), item.path])
      }
    }
    const renamedFrom = new Map<string, string>()
    const renamedAway = new Set<string>()
    for (const [content, removed] of removedByContent) {
      const added = addedByContent.get(content)
      if (removed.length !== 1 || added?.length !== 1) continue
      const from = removed[0] as string
      renamedFrom.set(added[0] as string, from)
      renamedAway.add(from)
    }
    return measured.flatMap((item): WorkspaceSessionChange[] => {
      if (renamedAway.has(item.path)) return []
      const from = renamedFrom.get(item.path)
      if (from !== undefined) return [{ path: item.path, kind: 'renamed', from }]
      const kind: WorkspaceGitStatusKind = item.before === undefined
        ? 'added'
        : item.after === undefined ? 'deleted' : 'modified'
      const delta = countChangedLines(item.before, item.after)
      return [{
        path: item.path,
        kind,
        ...delta === undefined ? {} : { linesAdded: delta.added, linesRemoved: delta.removed },
      }]
    })
  }

  /** Cut one patch to the configured byte cap, reporting whether it was cut. */
  private capPatch(patch: string): { patch: string; truncated: boolean } {
    const bytes = Buffer.from(patch, 'utf8')
    if (bytes.byteLength <= this.config.maxDiffBytes) return { patch, truncated: false }
    return { patch: bytes.subarray(0, this.config.maxDiffBytes).toString('utf8'), truncated: true }
  }

  /** Whether `path` is untracked, from a fresh porcelain read; anything else answers `tracked`. */
  private async pathKind(root: string, path: string, signal: AbortSignal): Promise<'untracked' | 'tracked'> {
    const output = await this.runGit(
      root,
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', path],
      this.config.maxStatusBytes,
      signal,
    )
    const { entries } = parsePorcelain(output.stdout, 1)
    return entries[0]?.kind === 'untracked' ? 'untracked' : 'tracked'
  }

  /**
   * Resolve the Session's workspace to its containing repository or find one
   * nested below it. Refuse ambiguous or overlarge directory scans.
   *
   * A host-run `git` cannot describe a world this host cannot reach (a remote
   * sandbox), and a directory outside any repository has no toplevel; both read
   * as "no repository here" rather than as failures.
   * @returns the repository root and path prefixes, or `undefined` when no repo exists.
   */
  private async resolveRepo(scope: WorkspaceFileScope, signal: AbortSignal): Promise<ResolvedRepo | undefined> {
    const pending = this.repoReads.get(scope.workspaceRoot)
    if (pending?.signal === signal) return pending.promise
    const promise = this.findRepo(scope, signal)
    const read = { signal, promise }
    this.repoReads.set(scope.workspaceRoot, read)
    try {
      return await promise
    } finally {
      if (this.repoReads.get(scope.workspaceRoot) === read) this.repoReads.delete(scope.workspaceRoot)
    }
  }

  private async findRepo(scope: WorkspaceFileScope, signal: AbortSignal): Promise<ResolvedRepo | undefined> {
    const target = await this.ctx.fs.resolve(scope.workspaceRoot, { signal })
    const workspaceRoot = this.ctx.fs.processPath(target)
    /* v8 ignore next -- a world this host cannot read (a remote sandbox); not exercised by the local test stack. */
    if (this.ctx.fs.processPathFromHostPath(workspaceRoot) === undefined) return undefined
    try {
      const top = await this.probeRepo(workspaceRoot, signal)
      if (top !== undefined) return this.repoAt(top, workspaceRoot)
    } catch (error: unknown) {
      if (!(error instanceof Error) || !isGitUnavailable(error.message)) throw error
      if (!isNotRepository(error.message)) return undefined
    }
    const scanRoot = target
    const pending = [scanRoot]
    const repositories = new Map<string, string>()
    let visited = 0
    while (pending.length > 0) {
      if (visited >= this.config.maxDiscoveryDirectories) {
        throw new RemoteError('workspace-git/failed',
          `Git folder search exceeded ${this.config.maxDiscoveryDirectories} directories; open the repository folder directly`,
          { command: 'detect' })
      }
      const directory = pending.shift()
      if (directory === undefined) break
      visited += 1
      const currentPath = this.ctx.fs.processPath(directory)
      const entries = await this.ctx.fs.listDir(directory, signal)
      if (entries.some(entry => entry.name === '.git')) {
        const top = await this.probeRepo(currentPath, signal)
        if (top !== undefined && samePath(top, currentPath)) repositories.set(top, top)
        if (repositories.size > 1) {
          throw new RemoteError('workspace-git/failed',
            'Multiple Git repositories are inside this folder; open the specific repository folder',
            { command: 'detect' })
        }
      }
      for (const entry of entries) {
        if (entry.type !== 'directory' || DISCOVERY_SKIP.has(entry.name)) continue
        pending.push(entry.target)
      }
    }
    const [top] = repositories.keys()
    return top === undefined ? undefined : this.repoAt(top, workspaceRoot)
  }

  private async probeRepo(cwd: string, signal: AbortSignal): Promise<string | undefined> {
    try {
      const output = await this.runGit(cwd, ['rev-parse', '--show-toplevel'], this.config.maxStatusBytes, signal)
      const top = output.stdout.trim()
      return top === '' ? undefined : top
    } catch (error: unknown) {
      if (error instanceof GitExit && isNotRepository(error.message)) return undefined
      throw error
    }
  }

  private repoAt(top: string, workspaceRoot: string): ResolvedRepo {
    this.watchedTops.add(top)
    const nested = path.relative(workspaceRoot, top).replace(/\\/g, '/')
    const within = path.relative(top, workspaceRoot).replace(/\\/g, '/')
    return { root: top, top, workspacePrefix: nested === '..' || nested.startsWith('../') ? '' : nested,
      repoPrefix: within === '..' || within.startsWith('../') ? '' : within }
  }

  private toWorkspacePath(repo: ResolvedRepo, gitPath: string): string | undefined {
    const normalized = gitPath.replace(/\\/g, '/')
    if (repo.workspacePrefix !== '') return `${repo.workspacePrefix}/${normalized}`
    if (repo.repoPrefix !== '') {
      if (normalized !== repo.repoPrefix && !normalized.startsWith(`${repo.repoPrefix}/`)) return undefined
      return normalized === repo.repoPrefix ? '' : normalized.slice(repo.repoPrefix.length + 1)
    }
    return normalized
  }

  private toGitPath(repo: ResolvedRepo, workspacePath: string): string {
    const normalized = path.posix.normalize(workspacePath.replace(/\\/g, '/'))
    if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
      throw new RemoteError('gateway/bad-request', 'path is outside the selected workspace', {})
    }
    if (repo.workspacePrefix !== '') {
      if (normalized !== repo.workspacePrefix && !normalized.startsWith(`${repo.workspacePrefix}/`)) {
        throw new RemoteError('gateway/bad-request', 'path is outside the Git repository selected by this workspace', {})
      }
      return normalized === repo.workspacePrefix ? '.' : normalized.slice(repo.workspacePrefix.length + 1)
    }
    return repo.repoPrefix === '' ? normalized : `${repo.repoPrefix}/${normalized}`
  }

  /** Resolve the detected repository root, or throw the standard unavailable error. */
  private async repoRootOrThrow(scope: WorkspaceFileScope, signal: AbortSignal): Promise<string> {
    const repo = await this.resolveRepo(scope, signal)
    if (repo === undefined) throw new RemoteError('workspace-git/unavailable', 'workspace is not a readable Git repository', {})
    return repo.root
  }

  /** Run a mutation, throwing a failed-command error on a non-zero exit. */
  private async mutate(root: string, args: readonly string[], command: string, signal: AbortSignal): Promise<void> {
    const run = await this.capture(root, args, this.config.maxStatusBytes, signal)
    if (run.exitCode !== 0) throw new RemoteError('workspace-git/failed', summarize(run), { command })
  }

  /** Run one git command in `cwd`, returning its streams and exit code; never throws on a non-zero exit. */
  private async capture(cwd: string, args: readonly string[], maxBytes: number, signal: AbortSignal): Promise<GitCapture> {
    const git = await this.ctx.subprocess.resolveExecutable('git', undefined, signal)
    const handle = this.ctx.subprocess.spawn({
      argv: [git, ...args],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes },
        stderr: { maxBytes: 256 * 1024 },
      },
      graceMs: this.config.graceMs,
      ...hostBinaryContainment(),
      signal,
    })
    const outcome = await handle.done
    const out = handle.collected.stdout?.readFrom(0)
    const err = handle.collected.stderr?.readFrom(0)
    /* v8 ignore start -- collect mode always yields readers, so these absent-reader fallbacks are defensive. */
    const stdout = out?.text ?? ''
    const truncated = out?.lossy ?? false
    const stderr = err?.text ?? ''
    /* v8 ignore stop */
    return { stdout, stderr, exitCode: outcome.exitCode, truncated }
  }

  /** Run one git command, capping stdout, throwing {@link GitExit} on a non-zero exit. */
  private async runGit(cwd: string, args: readonly string[], maxBytes: number, signal: AbortSignal): Promise<GitRun> {
    const captured = await this.capture(cwd, args, maxBytes, signal)
    const run: GitRun = { stdout: captured.stdout, truncated: captured.truncated }
    if (captured.exitCode !== 0) {
      /* v8 ignore start -- argv always carries the verb, and stderr is present on a real git failure; the fallbacks are defensive. */
      const detail = (captured.stderr || captured.stdout).trim()
      throw new GitExit(`git ${args[0] ?? ''} exited ${String(captured.exitCode)}: ${detail}`, run)
      /* v8 ignore stop */
    }
    return run
  }
}

/** One captured `git` run: its stdout and whether the byte cap cut it. */
interface GitRun {
  readonly stdout: string
  readonly truncated: boolean
}

/** A full `git` capture: both streams, the exit code, and the truncation flag. */
interface GitCapture {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
  readonly truncated: boolean
}

/** Join a run's two streams into one human-readable summary, blank parts dropped. */
function summarize(run: { readonly stdout: string; readonly stderr: string }): string {
  return [run.stdout.trim(), run.stderr.trim()].filter(part => part !== '').join('\n')
}

/** A non-zero `git` exit, carrying the run so a caller that expects it (diff --no-index) can read the output. */
class GitExit extends Error {
  constructor(message: string, readonly output: GitRun) {
    super(message)
    this.name = 'GitExit'
  }
}

/** A repository with no commit yet: `git diff HEAD` cannot resolve HEAD, which is not a real failure here. */
function isNoHead(message: string): boolean {
  const signals = [
    'unknown revision', 'bad revision', 'ambiguous argument \'HEAD\'',
    'does not have a commit checked out', 'fatal: your current branch .* does not have any commits',
  ]
  return new RegExp(signals.join('|'), 'i').test(message)
}

/** The platform's null device, the empty side of an `--no-index` diff for an untracked file. */
function nullDevice(): string {
  /* v8 ignore next -- one arm runs per platform; the other cannot be reached in the same test run. */
  return process.platform === 'win32' ? 'NUL' : '/dev/null'
}

/** A human-readable message for a git failure, whatever the thrown value was. */
function gitFailureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default WorkspaceGit
