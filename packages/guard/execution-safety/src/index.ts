/**
 * Native execution-safety service: bounded, restorable file transactions over the
 * mounted `ctx.fs` execution world, plus non-destructive Git workspace observations.
 *
 * Snapshots and restorations go through the filesystem seam, so a transaction always
 * touches the same world the mutations did — a local backend, a sandbox backend, and a
 * remote sandbox each restore through their own provider. Process execution stays with
 * `ctx.subprocess`; this service spawns nothing except Git.
 * @module @eddym06/traceagent-execution-safety
 */

import { Context, Service } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { FsTarget } from '@eddym06/traceagent-fs'
import type { SandboxExecutionPolicy } from '@eddym06/traceagent-sandbox'
import type {} from '@eddym06/traceagent-sandbox-policy'
import type { Session } from '@eddym06/traceagent-session'
import { resolveBranchWorkspaceRoot } from '@eddym06/traceagent-workspace-branch-view'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type {} from '@eddym06/traceagent-subprocess'
import { randomUUID } from '@eddym06/traceagent-util-crypto'

/** Plugin configuration for the execution-safety service. */
export interface Config {
  /** Workspace root for Git observations; `.` resolves to the filesystem provider's own workspace. */
  root?: string
  /** Largest number of files one transaction may capture (default 200). */
  maxFiles?: number
  /** Largest single captured file in bytes (default 33554432). */
  maxFileBytes?: number
  /** Largest total captured bytes across one transaction (default 134217728). */
  maxTotalBytes?: number
  /** Age in ms past which an unfinished transaction is reported as possibly abandoned (default 600000). */
  abandonedAfterMs?: number
}

/** Resolved configuration (schemastery has applied every default). */
type ResolvedConfig = Required<Config>

const DEFAULT_MAX_FILES = 200
const DEFAULT_MAX_FILE_BYTES = 32 * 1024 * 1024
const DEFAULT_MAX_TOTAL_BYTES = 128 * 1024 * 1024
const DEFAULT_ABANDONED_AFTER_MS = 10 * 60 * 1000
const GIT_GRACE_MS = 2_000

/** Lifecycle state of one transaction. */
export type TransactionState = 'active' | 'committed' | 'rolled_back' | 'rollback_failed'

/** One file's captured pre-operation state. */
export interface FileSnapshot {
  /** The captured target, in the execution world the transaction restores through. */
  readonly target: FsTarget
  /** Whether a regular file existed at capture time. */
  readonly existed: boolean
  /** The captured bytes; present iff `existed`. */
  readonly content?: Uint8Array
}

/** One file whose restoration failed. */
export interface RollbackFailure {
  /** Display path of the file that could not be restored. */
  readonly path: string
  /** The failure message, carried verbatim from the provider. */
  readonly reason: string
}

/** Result of {@link ExecutionTransaction.rollback}. */
export interface RollbackOutcome {
  /** State after this call: `rolled_back`, or `rollback_failed` when any file could not be restored. */
  readonly state: TransactionState
  /** Files whose captured content was written back. */
  readonly restored: number
  /** Files created after the snapshot that were removed. */
  readonly removed: number
  /** Files already in their captured state, so no removal was needed. */
  readonly unchanged: number
  /** Per-file restoration failures; empty on a clean rollback. */
  readonly failures: readonly RollbackFailure[]
}

/** Options of {@link ExecutionSafety.begin}. */
export interface BeginOptions {
  /** Cancellation for the capture reads. */
  signal?: AbortSignal
  /**
   * The sandbox policy the transaction restores under, normally from
   * {@link ExecutionSafety.standingPolicy}. A confining filesystem fences the
   * rollback writes and removals with it; without one it falls back to the
   * deployment default policy, which rejects a workspace outside the server's
   * own root. Omit it on a filesystem that does not confine.
   */
  sandboxPolicy?: SandboxExecutionPolicy
}

/** One live transaction. */
export interface ExecutionTransaction {
  /** Service-minted identity, stable across commit and rollback. */
  readonly id: string
  /** Current lifecycle state. */
  readonly state: TransactionState
  /** Files captured at `begin`. */
  readonly files: readonly FileSnapshot[]
  /**
   * Release the transaction without restoring anything.
   * @returns `true` when this call performed the commit, `false` when the transaction had already finalized.
   */
  commit(): boolean
  /**
   * Restore every captured file, or report what could not be restored. Idempotent:
   * concurrent and repeated calls share one result, and a committed transaction is
   * never rolled back (it reports its own terminal state with an empty outcome).
   * @returns the restoration outcome; a non-empty `failures` array means the working
   *   tree does not match the captured state.
   */
  rollback(): Promise<RollbackOutcome>
}


/**
 * Roll a transaction back after `error` and rethrow it. When some files could not be
 * restored, the rethrown error says which, with the original error as its cause.
 * @param transaction - the open transaction to undo.
 * @param error - the failure that ended the change.
 * @returns never; it always throws.
 */
export async function rollbackAndRethrow(transaction: Pick<ExecutionTransaction, 'rollback'>, error: unknown): Promise<never> {
  const outcome = await transaction.rollback()
  if (outcome.failures.length > 0) {
    const detail = outcome.failures.map(failure => `${failure.path}: ${failure.reason}`).join('; ')
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} — and the rollback could not restore ${String(outcome.failures.length)} file(s): ${detail}`,
      { cause: error },
    )
  }
  throw error
}

/** Non-destructive Git facts for the workspace. */
export interface GitObservation {
  /** Whether the workspace is inside a readable Git repository. */
  readonly available: boolean
  /** `git status --short` output, or an empty string when unavailable. */
  readonly status: string
  /** `git diff --binary` output, or an empty string when unavailable. */
  readonly diff: string
}

/** A Git observation bound to the workspace it describes. */
export interface GitCheckpoint extends GitObservation {
  /** Execution-world path the observation describes. */
  readonly root: string
}

declare module '@eddym06/cordis' {
  interface Context {
    executionSafety: ExecutionSafety
  }
}

/** `git` exits non-zero for a workspace it cannot describe; that is unavailability, not failure. */
function isGitUnavailable(message: string): boolean {
  return /not a git repository|not found on PATH|not an executable file|not a working tree/i.test(message)
}

/** Reject a configured bound the service cannot honor. */
function assertPositive(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`execution-safety: ${name} must be a positive safe integer`)
  }
}

/** Deduplicate targets by their opaque key, preserving the caller's order. */
function dedupe(targets: readonly FsTarget[]): FsTarget[] {
  const seen = new Set<string>()
  const unique: FsTarget[] = []
  for (const target of targets) {
    const key = String(target.targetKey)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(target)
  }
  return unique
}

/** Native safety service mounted as `ctx.executionSafety`. */
export class ExecutionSafety extends Service {
  static inject = ['fs', 'subprocess']

  static Config: z<Config> = z.object({
    root: z.string().default('.'),
    maxFiles: z.number().default(DEFAULT_MAX_FILES),
    maxFileBytes: z.number().default(DEFAULT_MAX_FILE_BYTES),
    maxTotalBytes: z.number().default(DEFAULT_MAX_TOTAL_BYTES),
    abandonedAfterMs: z.number().default(DEFAULT_ABANDONED_AFTER_MS),
  })

  /** Validated configuration. */
  readonly config: ResolvedConfig
  /** Live transactions, retained for disposal and abandonment reporting. */
  private readonly active = new Map<string, { startedAt: number; rollback: () => Promise<RollbackOutcome> }>()

  /**
   * @param ctx - the plugin context carrying `fs` and `subprocess`.
   * @param config - the resolved plugin configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'executionSafety')
    const resolved = config as ResolvedConfig
    assertPositive('maxFiles', resolved.maxFiles)
    assertPositive('maxFileBytes', resolved.maxFileBytes)
    assertPositive('maxTotalBytes', resolved.maxTotalBytes)
    assertPositive('abandonedAfterMs', resolved.abandonedAfterMs)
    if (resolved.maxFileBytes > resolved.maxTotalBytes) {
      throw new Error('execution-safety: maxFileBytes cannot exceed maxTotalBytes')
    }
    this.config = resolved
    ctx.effect(() => async () => {
      // Disposal restores every unfinished transaction while the fs provider is still mounted.
      const pending = [...this.active.values()]
      this.active.clear()
      for (const entry of pending) await entry.rollback()
    }, 'execution-safety transaction cleanup')
  }

  /**
   * Capture the current state of `targets` so a later rollback can restore it. Every
   * target is read through `ctx.fs`, so the snapshot belongs to the same execution
   * world as the mutations it protects.
   * @param targets - resolved targets to capture; duplicates are captured once.
   * @param opts - cancellation for the capture reads and the sandbox policy the rollback runs under.
   * @returns the live transaction.
   * @throws Error when a target is not a regular file, or when a configured file-count or byte limit is exceeded.
   */
  async begin(targets: readonly FsTarget[], opts?: BeginOptions): Promise<ExecutionTransaction> {
    const signal = opts?.signal
    const sandboxPolicy = opts?.sandboxPolicy
    const unique = dedupe(targets)
    if (unique.length > this.config.maxFiles) {
      throw new Error(`execution-safety: ${String(unique.length)} targets exceed the ${String(this.config.maxFiles)}-file transaction limit`)
    }
    this.reportAbandoned()
    const files: FileSnapshot[] = []
    let totalBytes = 0
    for (const target of unique) {
      signal?.throwIfAborted()
      const info = await this.ctx.fs.stat(target, signal)
      if (info === undefined) {
        files.push({ target, existed: false })
        continue
      }
      if (info.type !== 'file') {
        throw new Error(`execution-safety: snapshot target is not a regular file: ${target.displayPath}`)
      }
      if (info.size !== undefined && info.size > this.config.maxFileBytes) {
        throw new Error(`execution-safety: ${target.displayPath} is ${String(info.size)} bytes, over the ${String(this.config.maxFileBytes)}-byte per-file limit`)
      }
      const content = await this.ctx.fs.readBytes(target, signal, this.config.maxFileBytes)
      totalBytes += content.byteLength
      if (totalBytes > this.config.maxTotalBytes) {
        throw new Error(`execution-safety: the transaction would capture more than ${String(this.config.maxTotalBytes)} bytes`)
      }
      files.push({ target, existed: true, content })
    }

    const id = randomUUID()
    let state: TransactionState = 'active'
    let rollbackResult: Promise<RollbackOutcome> | undefined

    const rollbackNow = async (): Promise<RollbackOutcome> => {
      if (state === 'committed') return { state, restored: 0, removed: 0, unchanged: 0, failures: [] }
      /* v8 ignore next -- the memoized promise keeps a second call from reaching this state guard. */
      if (state !== 'active') return { state, restored: 0, removed: 0, unchanged: 0, failures: [] }
      this.active.delete(id)
      let restored = 0
      let removed = 0
      let unchanged = 0
      const failures: RollbackFailure[] = []
      for (const snapshot of files) {
        try {
          const current = await this.ctx.fs.stat(snapshot.target)
          if (!snapshot.existed) {
            if (current === undefined) {
              unchanged += 1
              continue
            }
            await this.ctx.fs.remove(snapshot.target, undefined, undefined, sandboxPolicy)
            removed += 1
            continue
          }
          // Unconditional by design: the snapshot exists to overwrite whatever the
          // operation left behind, so a version guard would defeat the restoration.
          await this.ctx.fs.writeBytes(snapshot.target, snapshot.content ?? new Uint8Array(), undefined, undefined, sandboxPolicy)
          restored += 1
        } catch (error: unknown) {
          failures.push({
            path: snapshot.target.displayPath,
            reason: error instanceof Error ? error.message : String(error),
          })
        }
      }
      state = failures.length === 0 ? 'rolled_back' : 'rollback_failed'
      if (failures.length > 0) {
        this.ctx.logger.warn(
          `execution-safety: rollback of transaction ${id} could not restore ${String(failures.length)} file(s): ${failures.map(failure => `${failure.path}: ${failure.reason}`).join('; ')}`,
        )
      }
      return { state, restored, removed, unchanged, failures }
    }

    const transaction: ExecutionTransaction = {
      id,
      files,
      get state(): TransactionState {
        return state
      },
      commit: (): boolean => {
        if (state !== 'active') return false
        state = 'committed'
        this.active.delete(id)
        return true
      },
      rollback: async (): Promise<RollbackOutcome> => {
        rollbackResult ??= rollbackNow()
        const outcome = await rollbackResult
        return { ...outcome, state }
      },
    }
    this.active.set(id, {
      startedAt: Date.now(),
      rollback: async () => {
        rollbackResult ??= rollbackNow()
        return rollbackResult
      },
    })
    return transaction
  }

  /**
   * The sandbox policy a session's standing mode puts on its file mutations: the
   * session's mode (else the deployment default) rooted at its workspace, or at
   * its isolated branch view when it has one. This is the policy the `write`,
   * `edit`, and `delete` tools stamp before any escalation, so a tool that
   * mutates through `ctx.fs` stamps it on every write and passes it to
   * {@link begin} to fence the rollback the same way.
   * @param session - the calling session; omit for a call that belongs to none.
   * @returns the policy, or `undefined` when the mounted filesystem does not
   *   confine (nothing to stamp).
   * @throws Error when the filesystem confines but `ctx.sandboxPolicy` is not mounted.
   */
  async standingPolicy(session?: Session): Promise<SandboxExecutionPolicy | undefined> {
    if (this.ctx.fs.sandboxMode === undefined) return undefined
    const policy = this.ctx.get('sandboxPolicy')
    if (policy === undefined) {
      throw new Error('execution-safety: the mounted filesystem confines but ctx.sandboxPolicy is missing')
    }
    const standing = policy.resolve(session === undefined ? {} : { session })
    const isolatedRoot = session === undefined
      ? undefined
      : await resolveBranchWorkspaceRoot(this.ctx.get('workspaceBranchViews'), session.id, standing.workspaceRoot)
    return isolatedRoot === undefined ? standing : { ...standing, workspaceRoot: isolatedRoot }
  }

  /** Report transactions that outlived the abandonment window without forcing them closed. */
  private reportAbandoned(): void {
    const cutoff = Date.now() - this.config.abandonedAfterMs
    for (const [id, entry] of this.active) {
      if (entry.startedAt < cutoff) {
        this.ctx.logger.warn(`execution-safety: transaction ${id} has been active for over ${String(this.config.abandonedAfterMs)}ms`)
      }
    }
  }

  /**
   * List the ids of transactions still awaiting commit or rollback.
   * @returns the live transaction ids.
   */
  pending(): string[] {
    return [...this.active.keys()]
  }

  /** The workspace path Git is observed in, resolved through the mounted filesystem. */
  private async gitRoot(signal?: AbortSignal): Promise<string> {
    const target = await this.ctx.fs.resolve(this.config.root, signal === undefined ? undefined : { signal })
    return this.ctx.fs.processPath(target)
  }

  /** Run one git command in `cwd` and return its stdout. */
  private async runGit(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
    const git = await this.ctx.subprocess.resolveExecutable('git', undefined, signal)
    const handle = this.ctx.subprocess.spawn({
      argv: [git, ...args],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: 4 * 1024 * 1024 },
        stderr: { maxBytes: 256 * 1024 },
      },
      graceMs: GIT_GRACE_MS,
      ...hostBinaryContainment(),
      signal,
    })
    const outcome = await handle.done
    const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    if (outcome.exitCode !== 0) {
      throw new Error(`execution-safety: git ${args[0] ?? ''} failed: ${(stderr || stdout).trim()}`)
    }
    return stdout
  }

  /**
   * Return non-destructive Git facts for the workspace: the short status and a
   * binary-safe diff. Never commits, stashes, resets, or writes to the repository.
   * @param signal - optional cancellation for both commands.
   * @returns the observation, with `available: false` when the workspace is not a
   *   readable repository or the harness host cannot read this execution world.
   */
  async observeGit(signal?: AbortSignal): Promise<GitObservation> {
    try {
      const root = await this.gitRoot(signal)
      // A host-run `git` cannot describe a world this host cannot read (a remote sandbox).
      if (this.ctx.fs.processPathFromHostPath(root) === undefined) {
        return { available: false, status: '', diff: '' }
      }
      const [status, diff] = await Promise.all([
        this.runGit(root, ['status', '--short'], signal),
        this.runGit(root, ['diff', '--binary'], signal),
      ])
      return { available: true, status, diff }
    } catch (error: unknown) {
      if (error instanceof Error && isGitUnavailable(error.message)) {
        return { available: false, status: '', diff: '' }
      }
      throw error
    }
  }

  /**
   * Capture the workspace's current Git facts without creating commits or changing files.
   * @param signal - optional cancellation.
   * @returns the observation bound to the workspace it describes.
   */
  async checkpoint(signal?: AbortSignal): Promise<GitCheckpoint> {
    const root = await this.gitRoot(signal)
    const observation = await this.observeGit(signal)
    return { root, ...observation }
  }
}

export default ExecutionSafety
