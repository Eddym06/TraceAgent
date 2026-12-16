/**
 * Undo for in-place turns: selects the turns from `fromTurn` to the last one,
 * plans each path from its oldest prior state and newest after state, refuses
 * paths the user changed (or changed between turns), writes a durable recovery
 * plan, and applies the restore under a version guard so a concurrent edit is a
 * conflict instead of an overwrite.
 *
 * A conflicting path blocks the whole restore: every applied path is rolled
 * back and the turns stay restorable. `partial: true` accepts the partial
 * result instead, restoring the paths without conflicts and consuming the turns
 * with `mode: 'partial'`, so a later retry reports `already-undone` rather than
 * rediscovering the same conflict. `retryConflicts` is that later retry: it
 * reconsiders only the paths the earlier partial undo reported and marks the
 * turns `mode: 'all'` when none of them conflicts now. `allowLimited` decides
 * separately whether a turn that hit a coverage limit may be selected at all.
 * `paths` narrows an apply to a per-file review selection: it restores only
 * those paths and leaves the turns pending unless the selection covers every
 * path that still needs a write.
 * @module @eddym06/traceagent-session-checkpoint-policy/undo
 */

import { createHash } from 'node:crypto'
import { runWithSuppressedFsMutations } from '@eddym06/traceagent-fs'
import type { FileSystem, FsPathInfo, FsVersion, FsTarget } from '@eddym06/traceagent-fs'
import { countChangedLines } from '@eddym06/traceagent-workspace-checkpoint-store'
import { pathKey } from './path-key.ts'
import {
  CHANGE_JOURNAL_AFTER_READ_FAILED,
  CHANGE_JOURNAL_AFTER_UNREADABLE,
  CHANGE_JOURNAL_CORRUPT,
  CHANGE_JOURNAL_INTERRUPTED,
  JournalUndoneError,
  UNDO_RECOVERY_FILE,
  deleteUndoRecovery,
  normalizeJournalPath,
  readUndoRecoveries,
  UNDO_REASON_ALREADY_UNDONE,
  UNDO_REASON_CONFLICT,
  UNDO_REASON_MODIFIED_BETWEEN_TURNS,
  UNDO_REASON_NOTHING_TO_REDO,
  UNDO_REASON_NOT_A_FILE,
  UNDO_REASON_NOT_IN_PLACE,
  UNDO_REASON_NOT_PARTIAL,
  UNDO_REASON_PRIOR_UNAVAILABLE,
  UNDO_REASON_RECREATED,
  UNDO_REASON_SHELL_ORIGIN_UNKNOWN,
  UNDO_REASON_REDO_UNAVAILABLE,
  UNDO_REASON_SYMLINK,
  UNDO_REASON_TOO_LARGE,
  UNDO_REASON_TURN_CORRUPT,
  UNDO_REASON_TURN_INTERRUPTED,
  UNDO_REASON_TURN_OPEN,
  UNDO_REASON_TURN_PARTIAL,
  UNDO_REASON_TURN_UNAVAILABLE,
  UNDO_REASON_TURN_UNKNOWN,
  UNDO_REASON_UNDO_IN_PROGRESS,
  UNDO_REASON_UNDONE_IN_RANGE,
  UNDO_REASON_UNREADABLE,
  UndoApplyError,
  UndoUnavailableError,
  writeUndoRecovery,
} from '@eddym06/traceagent-workspace-change-journal'
import type {
  ChangeJournal,
  JournalEntry,
  JournalRestorationEntry,
  JournalRestorationRecord,
  JournalTurnRecord,
  UndoConflict,
  UndoConflictExternal,
  UndoRecoveryOutcome,
  UndoRecoveryRecord,
  UndoRestoredFile,
  UndoTurnsReport,
  UndoTurnsRequest,
  WorkspaceUndoTarget,
  WorkspaceUndoTimeline,
} from '@eddym06/traceagent-workspace-change-journal'

/** How many paths the planner reads and stores at once. */
const BLOB_CONCURRENCY = 8

/** Inputs for {@link createWorkspaceUndo}. */
export interface WorkspaceUndoOptions {
  /** Durable journal that supplies paths, prior bytes, and the undone marker. */
  readonly journal: ChangeJournal
  /** Resolves the mounted filesystem at call time. */
  readonly files: () => FileSystem | undefined
  /** Largest content one path may hold while restoring; a larger current file is a conflict. */
  readonly maxFileBytes: number
  /** Whether the session currently has an open in-place turn; a running turn blocks undo. */
  readonly hasOpenTurn: (sessionId: string) => boolean
  /** Clock for recovery timestamps; defaults to `Date.now`. */
  readonly now?: () => number
  /** Diagnostic sink for a recovered or abandoned recovery plan. */
  readonly warn?: (message: string) => void
  /**
   * Report one path the restore just rewrote, so the surfaces that watch the
   * workspace (the Files pane feed) learn about a change no tool made.
   * @param target - the resolved target the restore wrote or removed.
   * @param state - the state the restore left behind.
   */
  readonly observe?: (target: FsTarget, state: 'present' | 'absent', version?: FsVersion) => void
  /**
   * Latest external change per path since `sinceMs`, keyed by {@link externalKey}. Supplying it
   * lets a conflict name the change that explains it; omission leaves conflicts unannotated.
   */
  readonly externalChanges?: (sessionId: string, sinceMs: number) => Promise<ReadonlyMap<string, UndoConflictExternal>>
}

/**
 * Comparison key of a journal path against the watcher's spelling of it: tools type a path,
 * the watcher reports it as stored, and Windows and macOS do not distinguish case.
 * @param path - journal-relative path.
 * @returns the key.
 */
export function externalKey(path: string): string {
  return pathKey(path)
}

/** One path's final plan: the prior state to restore and the state expected now. */
interface PlannedFile {
  readonly path: string
  readonly action: 'restored' | 'removed'
  readonly origin?: 'shell-comparison'
  /** Hash to restore; absent when the action removes the path. */
  readonly targetHash?: string
  /** Hash the path should have now; absent when it should be absent now. */
  readonly expectedHash?: string
  /** A turn pair disagrees about the content between them. */
  readonly brokenChain: boolean
}

/** Sum the per-file counts a report carries; absent when nothing was measured. */
function totalDelta(
  applied: readonly UndoRestoredFile[],
): Pick<UndoTurnsReport, 'totalLinesAdded' | 'totalLinesRemoved'> {
  let added: number | undefined
  let removed: number | undefined
  for (const file of applied) {
    if (file.linesAdded !== undefined) added = (added ?? 0) + file.linesAdded
    if (file.linesRemoved !== undefined) removed = (removed ?? 0) + file.linesRemoved
  }
  return {
    ...added === undefined ? {} : { totalLinesAdded: added },
    ...removed === undefined ? {} : { totalLinesRemoved: removed },
  }
}

/** Whether a path exists as a regular file, after the symlink and type checks. */
type Probe =
  | { readonly kind: 'absent' }
  | { readonly kind: 'file'; readonly version: FsVersion; readonly size: number }
  | { readonly kind: 'conflict'; readonly reason: string; readonly detail?: string }

/** A probed file plus the bytes read from it. */
type CurrentState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'file'; readonly bytes: Uint8Array; readonly hash: string; readonly version: FsVersion; readonly size: number }
  | { readonly kind: 'conflict'; readonly reason: string; readonly detail?: string }

/** What the plan keeps per path once the bytes are stored: no content stays in memory. */
type KnownState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'file'; readonly hash: string; readonly version: FsVersion; readonly size: number }
  | { readonly kind: 'conflict'; readonly reason: string; readonly detail?: string }

/** Hash raw bytes exactly as the journal did at seal time. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Reasons that make a whole turn impossible to restore even with `partial`. */
const UNAVAILABLE_LIMITS = new Set([CHANGE_JOURNAL_AFTER_READ_FAILED, CHANGE_JOURNAL_AFTER_UNREADABLE])

/** Whether a limit only narrows coverage instead of invalidating the after state. */
function isPartialLimit(limit: string): boolean {
  return !UNAVAILABLE_LIMITS.has(limit)
}

/**
 * The sandbox policy every restore write runs under. An undo is the user's explicit
 * request to reverse writes the session already made inside its workspace, so it
 * may write under that root even when the deployment default is `read-only`; the
 * root bounds it, so it can never reach outside the turn's workspace. Without this,
 * the sandboxed filesystem falls back to the deployment default for a call that
 * belongs to no session and rejects the first restore write.
 * @param root - absolute logical workspace root recorded by the turn.
 * @returns the policy to pass to `writeBytes` and `remove`.
 */
function restorePolicy(root: string): { mode: 'workspace-write'; workspaceRoot: string } {
  return { mode: 'workspace-write', workspaceRoot: root }
}

/** Whether a backend rejection observed a version that moved under the restore. */
function isStaleVersion(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'FS_STALE_VERSION'
}

/** The `code` of a backend failure, when it carries one. */
function errorCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

/**
 * One session's undo lock. `held` stays true while ownership is handed to a
 * waiter, so the lock is never free between two holders.
 */
interface SessionLock {
  /** Waiters in arrival order; each one already owns the lock when it runs. */
  readonly waiters: Array<() => void>
  held: boolean
}

/**
 * Build the undo plan for one file from its oldest and newest entries.
 * @param path - journal-relative path.
 * @param oldest - first entry recorded inside the selected turns.
 * @param newest - last entry recorded inside the selected turns.
 * @param brokenChain - whether a consecutive turn pair broke the before/after chain.
 * @returns the plan for that path.
 */
function planFile(path: string, oldest: JournalEntry, newest: JournalEntry, brokenChain: boolean, shellObserved: boolean): PlannedFile {
  const targetHash = oldest.existedBefore ? oldest.beforeHash : undefined
  return {
    path,
    action: oldest.existedBefore ? 'restored' : 'removed',
    ...shellObserved ? { origin: 'shell-comparison' as const } : {},
    ...targetHash === undefined ? {} : { targetHash },
    ...newest.afterHash === undefined ? {} : { expectedHash: newest.afterHash },
    brokenChain,
  }
}

/**
 * Restore in-place turns from a change journal.
 * @param options - journal, filesystem access, size cap, open-turn probe, clock, and diagnostics.
 * @returns the undo service registered on the context.
 */
export function createWorkspaceUndo(options: WorkspaceUndoOptions): WorkspaceUndoTarget {
  const now = options.now ?? Date.now
  const locks = new Map<string, SessionLock>()
  let recovery: Promise<void> | undefined

  /** The lock record for one session, created on first use. */
  function lockFor(sessionId: string): SessionLock {
    const existing = locks.get(sessionId)
    if (existing !== undefined) return existing
    const created: SessionLock = { held: false, waiters: [] }
    locks.set(sessionId, created)
    return created
  }

  /** The release callback for `lock`; the first call hands ownership on. */
  function releaseOf(sessionId: string, lock: SessionLock): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = lock.waiters.shift()
      if (next === undefined) {
        lock.held = false
        locks.delete(sessionId)
        return
      }
      // Ownership moves inside this call, so no caller can claim the lock in between.
      next()
    }
  }

  /** Take the lock now, or return `undefined` when another holder has it. */
  function tryClaim(sessionId: string): (() => void) | undefined {
    const lock = lockFor(sessionId)
    if (lock.held) return undefined
    lock.held = true
    return releaseOf(sessionId, lock)
  }

  /** Wait for the lock; the waiter owns it as soon as the promise resolves. */
  async function claim(sessionId: string): Promise<() => void> {
    const lock = lockFor(sessionId)
    if (lock.held) await new Promise<void>((resolve) => { lock.waiters.push(resolve) })
    else lock.held = true
    return releaseOf(sessionId, lock)
  }

  function required(): FileSystem {
    const files = options.files()
    if (files === undefined) throw new Error('undo requires the filesystem service')
    return files
  }

  /** Select and validate the turn range the request names. */
  async function selection(sessionId: string, fromTurn: number, allowLimited: boolean): Promise<JournalTurnRecord[]> {
    if (!Number.isSafeInteger(fromTurn) || fromTurn < 1) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_UNKNOWN)
    }
    const recorded = await options.journal.list(sessionId)
    if (recorded.length === 0) throw new UndoUnavailableError(sessionId, UNDO_REASON_NOT_IN_PLACE)
    if (recorded.some(record => record.limits.includes(CHANGE_JOURNAL_CORRUPT))) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_CORRUPT)
    }
    const selected = recorded.filter(record => record.turn >= fromTurn)
    if (selected.length === 0) throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_UNKNOWN)
    // An interrupted turn cannot describe what its process changed after the last
    // capture, so it needs the same explicit acceptance as any other limited turn;
    // it never seals, so it is not reported as merely open.
    const interrupted = selected.filter(record => record.limits.includes(CHANGE_JOURNAL_INTERRUPTED))
    if (interrupted.length > 0 && !allowLimited) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_INTERRUPTED)
    }
    if (selected.some(record => !record.sealed && !record.limits.includes(CHANGE_JOURNAL_INTERRUPTED))) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_OPEN)
    }
    // Stepping back one turn at a time: turns undone from the newest end are already
    // reflected in the workspace, so only the turns still pending are restored. A
    // turn undone in full left nothing behind, so later turns chain over it, as they
    // do after a turn is run again. One a `partial` undo left older than a pending
    // turn would leave a hole the plan cannot chain over.
    const pending = selected.filter(record => record.undone === undefined)
    if (pending.length === 0) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_ALREADY_UNDONE)
    }
    const newestPending = Math.max(...pending.map(record => record.turn))
    if (selected.some(record => record.undone !== undefined && record.undone.mode !== 'all' && record.turn < newestPending)) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_UNDONE_IN_RANGE)
    }
    if (pending.some(record => !record.limits.every(isPartialLimit))) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_UNAVAILABLE)
    }
    if (!allowLimited && pending.some(record => record.limits.length > 0)) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_PARTIAL)
    }
    const root = pending[0]?.root
    if (root === undefined || pending.some(record => record.root !== root)) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_NOT_IN_PLACE)
    }
    return pending
  }

  /** Select the turns an earlier `partial` undo consumed and left in conflict. */
  async function retrySelection(sessionId: string, fromTurn: number): Promise<JournalTurnRecord[]> {
    if (!Number.isSafeInteger(fromTurn) || fromTurn < 1) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_UNKNOWN)
    }
    const recorded = await options.journal.list(sessionId)
    if (recorded.length === 0) throw new UndoUnavailableError(sessionId, UNDO_REASON_NOT_IN_PLACE)
    if (recorded.some(record => record.limits.includes(CHANGE_JOURNAL_CORRUPT))) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_CORRUPT)
    }
    const selected = recorded.filter(record => record.turn >= fromTurn)
    if (selected.length === 0) throw new UndoUnavailableError(sessionId, UNDO_REASON_TURN_UNKNOWN)
    // A retry only reconsiders paths the earlier undo reported; anything else
    // would restore a turn the user already accepted as finished.
    if (selected.some(record => record.undone?.mode !== 'partial')) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_NOT_PARTIAL)
    }
    const root = selected[0]?.root
    if (root === undefined || selected.some(record => record.root !== root)) {
      throw new UndoUnavailableError(sessionId, UNDO_REASON_NOT_IN_PLACE)
    }
    return selected
  }

  /**
   * Probe one planned path without reading its content: the checks that decide
   * whether a restore may even consider it. `path` comes from a turn record that
   * `isJournalEntry` validated when it was parsed, which rejects every component
   * a resolver could read as outside the turn's root.
   */
  async function probeState(files: FileSystem, root: string, path: string): Promise<Probe> {
    // A backend that raises ENOENT instead of answering "absent" describes the
    // same workspace, so both spellings reach the same plan decision.
    const lstat = async (relative: string): Promise<FsPathInfo | undefined> => {
      try {
        return await files.lstat(relative, { cwd: root })
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return undefined
        throw error
      }
    }
    const parts = path.split('/')
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/')
      const info = await lstat(parent)
      if (info?.type === 'symlink') return { kind: 'conflict', reason: UNDO_REASON_SYMLINK }
    }
    const entry = await lstat(path)
    if (entry === undefined) return { kind: 'absent' }
    if (entry.type === 'symlink') return { kind: 'conflict', reason: UNDO_REASON_SYMLINK }
    if (entry.type !== 'file') return { kind: 'conflict', reason: UNDO_REASON_NOT_A_FILE }
    const target = await files.resolve(path, { cwd: root })
    const info = await files.stat(target)
    if (info === undefined) return { kind: 'absent' }
    if (info.type !== 'file') return { kind: 'conflict', reason: UNDO_REASON_NOT_A_FILE }
    const size = info.size ?? 0
    if (size > options.maxFileBytes) {
      return { kind: 'conflict', reason: UNDO_REASON_TOO_LARGE, detail: `${size} bytes` }
    }
    return { kind: 'file', version: info.version, size }
  }

  /** Read the current content of one planned path, hashing the raw bytes. */
  async function readState(files: FileSystem, root: string, path: string): Promise<CurrentState> {
    const probe = await probeState(files, root, path)
    if (probe.kind !== 'file') return probe
    const target = await files.resolve(path, { cwd: root })
    try {
      const bytes = await files.readBytes(target, undefined, options.maxFileBytes)
      return { kind: 'file', bytes, hash: sha256(bytes), version: probe.version, size: bytes.byteLength }
    } catch (error) {
      // A read failure is not a size problem: keep the backend code for the report.
      return { kind: 'conflict', reason: UNDO_REASON_UNREADABLE, detail: errorCode(error) ?? 'unknown' }
    }
  }

  /** One path's measured change: only the sides the undo actually moved. */
  type MeasuredDelta = { readonly linesAdded?: number; readonly linesRemoved?: number }

  /**
   * Measure what the undone turns did to one path, from the journal's prior
   * bytes and the file as it is now. Both sides are already in hand for the
   * paths the plan keeps, so this adds no read besides the stored prior blob.
   */
  async function measureDelta(
    sessionId: string,
    plan: PlannedFile,
    current: CurrentState,
  ): Promise<MeasuredDelta | undefined> {
    const after = current.kind === 'file' ? current.bytes : undefined
    if (plan.action === 'removed') {
      // The turns created the path, so every line it holds is an addition.
      const created = countChangedLines(undefined, after)
      return created === undefined ? undefined : { linesAdded: created.added }
    }
    const before = await options.journal.readBlob(sessionId, plan.targetHash as string)
    if (before === undefined) return undefined
    const delta = countChangedLines(before, after)
    if (delta === undefined) return undefined
    // A path the turns deleted has nothing left to count as added.
    return after === undefined
      ? { linesRemoved: delta.removed }
      : { linesAdded: delta.added, linesRemoved: delta.removed }
  }

  /** Resolve one path against the state the selected turns expect. */
  function judge(plan: PlannedFile, current: KnownState, force: boolean): UndoConflict | undefined {
    if (current.kind === 'conflict') {
      return { path: plan.path, reason: current.reason, ...current.detail === undefined ? {} : { detail: current.detail } }
    }
    // Content a command changed or deleted is safe to put back while the path is as the turn left it.
    // Removing what a command created is not: it can be the only copy of an excluded file it moved.
    if (plan.origin === 'shell-comparison' && plan.action === 'removed' && !force) {
      return { path: plan.path, reason: UNDO_REASON_SHELL_ORIGIN_UNKNOWN }
    }
    if (current.kind === 'absent') {
      if (plan.expectedHash === undefined) return undefined
      return force ? undefined : { path: plan.path, reason: UNDO_REASON_CONFLICT }
    }
    if (plan.expectedHash === undefined) {
      // The selected turns removed the path; a recreated file is a conflict unless forced.
      return force ? undefined : { path: plan.path, reason: UNDO_REASON_RECREATED }
    }
    if (current.hash === plan.expectedHash) return undefined
    return force ? undefined : { path: plan.path, reason: UNDO_REASON_CONFLICT }
  }

  /** Restore one planned path under the version observed immediately before this write. */
  async function applyOne(
    files: FileSystem,
    root: string,
    plan: PlannedFile,
    current: KnownState,
    sessionId: string,
  ): Promise<void> {
    const target: FsTarget = await files.resolve(plan.path, { cwd: root })
    if (plan.action === 'removed') {
      if (current.kind !== 'file') return
      await files.remove(target, { version: current.version }, undefined, restorePolicy(root))
      options.observe?.(target, 'absent')
      return
    }
    const bytes = await options.journal.readBlob(sessionId, plan.targetHash as string)
    if (bytes === undefined) throw new Error(`change journal lost the prior bytes of ${plan.path}`)
    const outcome = await files.writeBytes(
      target,
      bytes,
      current.kind === 'file' ? { kind: 'replaceIfVersion', version: current.version } : { kind: 'createIfAbsent' },
      undefined,
      restorePolicy(root),
    )
    options.observe?.(target, 'present', outcome.version)
  }

  /** Rewrite one path to the bytes captured in the recovery plan. */
  async function rollBackOne(
    files: FileSystem,
    root: string,
    file: UndoRecoveryRecord['files'][number],
    sessionId: string,
  ): Promise<void> {
    const target: FsTarget = await files.resolve(file.path, { cwd: root })
    if (file.currentHash === null) {
      await files.remove(target, undefined, undefined, restorePolicy(root))
      options.observe?.(target, 'absent')
      return
    }
    const bytes = await options.journal.readBlob(sessionId, file.currentHash)
    if (bytes === undefined) throw new Error(`change journal lost the rollback bytes of ${file.path}`)
    const outcome = await files.writeBytes(target, bytes, undefined, undefined, restorePolicy(root))
    options.observe?.(target, 'present', outcome.version)
  }

  /** Mark every selected turn undone, ignoring a turn an earlier attempt already marked. */
  async function markUndone(
    records: readonly JournalTurnRecord[],
    conflicts: readonly UndoConflict[],
    restorationId: string,
    replace = false,
  ): Promise<void> {
    const marker = {
      at: now(),
      mode: conflicts.length === 0 ? 'all' as const : 'partial' as const,
      ...conflicts.length === 0 ? {} : { conflicts: conflicts.map(conflict => conflict.path) },
      restorationId,
    }
    for (const record of records) {
      try {
        await options.journal.markUndone(record.sessionId, record.turn, marker, { replace })
      } catch (error) {
        if (error instanceof JournalUndoneError && error.reason === 'already-undone') continue
        throw error
      }
    }
  }

  /**
   * Append the restoration one finished plan leaves in the timeline.
   *
   * The id is derived from the turn and how many restorations that turn already
   * has, so finishing the same plan twice — a retry after a crash between the
   * restore and the marker — reproduces the record instead of adding a second.
   */
  async function appendRestoration(
    sessionId: string,
    root: string,
    ofTurn: number,
    kind: 'undo' | 'redo',
    mode: 'all' | 'partial',
    files: readonly UndoRecoveryRecord['files'][number][],
  ): Promise<JournalRestorationRecord> {
    const entries = files.map(file => ({ path: file.path, afterHash: file.currentHash }))
    const existing = (await options.journal.restorations(sessionId)).filter(record => record.ofTurn === ofTurn && record.kind === kind)
    const identical = existing.find(record => JSON.stringify(record.entries) === JSON.stringify(entries))
    // Reusing a record is only a retry when the turn already names it: the same
    // entries after a redo describe a new restoration, not a repeated one.
    const marker = (await options.journal.list(sessionId)).find(record => record.turn === ofTurn)?.undone
    if (identical !== undefined && marker?.restorationId === identical.id) return identical
    return await options.journal.recordRestoration({
      version: 1,
      id: `${kind}-${ofTurn}-${existing.length + 1}`,
      sessionId,
      root,
      at: now(),
      ofTurn,
      kind,
      mode,
      entries,
    })
  }

  /** Roll back every applied path, returning the paths whose rollback also failed. */
  async function rollBack(
    files: FileSystem,
    root: string,
    files_: readonly UndoRecoveryRecord['files'][number][],
    applied: readonly UndoRestoredFile[],
    sessionId: string,
  ): Promise<string[]> {
    const rollbackFailed: string[] = []
    await runWithSuppressedFsMutations(async () => {
      for (const file of [...files_].reverse()) {
        if (!applied.some(entry => entry.path === file.path)) continue
        try {
          await rollBackOne(files, root, file, sessionId)
        } catch {
          rollbackFailed.push(file.path)
        }
      }
    })
    return rollbackFailed
  }

  /**
   * Finish a recovery plan left by a process that died mid-restore. Paths that
   * match neither the recorded current state nor the target state are left
   * alone and reported as conflicts, and a plan for another root is discarded.
   */
  async function resume(record: UndoRecoveryRecord): Promise<UndoConflict[]> {
    const files = required()
    const recorded = await options.journal.list(record.sessionId)
    const root = recorded[0]?.root
    if (root === undefined || root !== record.root) {
      options.warn?.(`discarding undo recovery for session "${record.sessionId}": workspace root does not match the journal`)
      await deleteUndoRecovery(options.journal.root, record.sessionId)
      return []
    }
    const conflicts: UndoConflict[] = []
    await runWithSuppressedFsMutations(async () => {
      for (const file of record.files) {
        const current = await readState(files, record.root, file.path)
        if (current.kind === 'conflict') {
          conflicts.push({ path: file.path, reason: current.reason, ...current.detail === undefined ? {} : { detail: current.detail } })
          continue
        }
        const currentHash = current.kind === 'absent' ? null : current.hash
        if (currentHash === file.targetHash) continue
        if (currentHash !== file.currentHash) {
          conflicts.push({ path: file.path, reason: UNDO_REASON_CONFLICT })
          continue
        }
        const plan: PlannedFile = {
          path: file.path,
          action: file.action,
          ...file.targetHash === null ? {} : { targetHash: file.targetHash },
          brokenChain: false,
        }
        try {
          await applyOne(files, record.root, plan, current, record.sessionId)
        } catch (error) {
          conflicts.push({ path: file.path, reason: isStaleVersion(error) ? UNDO_REASON_CONFLICT : UNDO_REASON_UNREADABLE })
        }
      }
    })
    const turns = recorded.filter(candidate => candidate.turn >= record.fromTurn)
    if (record.kind === 'redo') {
      // A redo plan finishes forward: the state the turn left, then the marker.
      await appendRestoration(
        record.sessionId,
        record.root,
        record.fromTurn,
        'redo',
        conflicts.length === 0 ? 'all' : 'partial',
        record.files,
      )
      await options.journal.markRedone(record.sessionId, record.fromTurn)
      await deleteUndoRecovery(options.journal.root, record.sessionId)
      options.warn?.(`recovered an interrupted redo for session "${record.sessionId}" (${conflicts.length} conflict(s))`)
      return conflicts
    }
    if (record.consume !== false) {
      // Same completion order the live path uses: the restoration first, so a
      // crash before the markers repeats this record instead of losing the link.
      const restoration = await appendRestoration(
        record.sessionId,
        record.root,
        Math.max(...turns.map(turn => turn.turn)),
        'undo',
        conflicts.length === 0 ? 'all' : 'partial',
        record.files,
      )
      await markUndone(turns, conflicts, restoration.id)
    }
    await deleteUndoRecovery(options.journal.root, record.sessionId)
    options.warn?.(`recovered an interrupted undo for session "${record.sessionId}" (${conflicts.length} conflict(s))`)
    return conflicts
  }

  /** Run every pending recovery once; the first failure is logged and stops the sweep. */
  async function recoverNow(): Promise<number> {
    // A process that died mid-turn left a record nobody will seal; name it now so
    // the next undo explains the turn instead of reporting it as merely open.
    await options.journal.sweepInterrupted()
    const pending = await readUndoRecoveries(options.journal.root)
    let resolved = 0
    for (const entry of pending) {
      if (entry.record === undefined) {
        options.warn?.(`discarding unreadable undo recovery for session "${entry.sessionId}"`)
        await deleteUndoRecovery(options.journal.root, entry.sessionId).catch(() => {})
        continue
      }
      await resume(entry.record)
      resolved += 1
    }
    return resolved
  }

  /** Finish one session's pending recovery plan now, if it has one. */
  async function retryRecovery(sessionId: string): Promise<UndoRecoveryOutcome | undefined> {
    const pending = (await readUndoRecoveries(options.journal.root)).find(entry => entry.sessionId === sessionId)
    if (pending === undefined) return undefined
    if (pending.record === undefined) {
      options.warn?.(`discarding unreadable undo recovery for session "${sessionId}"`)
      await deleteUndoRecovery(options.journal.root, sessionId)
      return { resumed: false, conflicts: [] }
    }
    return { resumed: true, conflicts: await resume(pending.record) }
  }

  /**
   * Reapply what the newest undone turn left, from the restoration its undo registered.
   *
   * The write sequence mirrors {@link run}: a durable plan first, version-guarded
   * writes under suppressed capture, a rollback of every applied path on failure,
   * then the restoration and the cleared marker last.
   */
  async function redo(sessionId: string): Promise<UndoTurnsReport> {
    const records = await options.journal.list(sessionId)
    const undoneTurns = new Set(records.filter(record => record.undone !== undefined).map(record => record.turn))
    const restorations = await options.journal.restorations(sessionId)
    const candidate = [...restorations].reverse().find(record => record.kind === 'undo' && undoneTurns.has(record.ofTurn))
    if (candidate === undefined) throw new UndoUnavailableError(sessionId, UNDO_REASON_NOTHING_TO_REDO)
    const files = required()
    const root = candidate.root
    const conflicts: UndoConflict[] = []
    // A path whose bytes the journal still holds, ready to write back as the turn
    // left it; `undefined` bytes means the turn left the path absent.
    const ready: { entry: JournalRestorationEntry; bytes: Uint8Array | undefined }[] = []
    const recoveryFiles: UndoRecoveryRecord['files'][number][] = []
    let skipped = 0
    for (const entry of candidate.entries) {
      const current = await readState(files, root, entry.path)
      if (current.kind === 'conflict') {
        conflicts.push({ path: entry.path, reason: current.reason, ...current.detail === undefined ? {} : { detail: current.detail } })
        continue
      }
      const atTarget = entry.afterHash === null
        ? current.kind === 'absent'
        : current.kind === 'file' && current.hash === entry.afterHash
      // A path already in the state the turn left needs no write.
      if (atTarget) {
        skipped += 1
        continue
      }
      let bytes: Uint8Array | undefined
      if (entry.afterHash !== null) {
        bytes = await options.journal.readBlob(sessionId, entry.afterHash)
        // The journal lost the bytes a redo would write; forcing cannot invent them.
        if (bytes === undefined) {
          conflicts.push({ path: entry.path, reason: UNDO_REASON_REDO_UNAVAILABLE })
          continue
        }
      }
      ready.push({ entry, bytes })
      recoveryFiles.push({
        path: entry.path,
        action: entry.afterHash === null ? 'removed' : 'restored',
        targetHash: entry.afterHash,
        currentHash: current.kind === 'file' ? await options.journal.storeBlob(sessionId, current.bytes) : null,
      })
    }
    if (conflicts.length > 0) {
      // A redo either reapplies the whole restoration or reports why it cannot.
      return { applied: [], conflicts, skipped, modeRestored: false, dryRun: false }
    }
    const recovery: UndoRecoveryRecord = {
      version: 1,
      sessionId,
      fromTurn: candidate.ofTurn,
      root,
      startedAt: now(),
      files: recoveryFiles,
      consume: false,
      kind: 'redo',
    }
    await writeUndoRecovery(options.journal.root, recovery)

    const applied: UndoRestoredFile[] = []
    let failing: readonly string[] = []
    let failure: unknown
    try {
      await runWithSuppressedFsMutations(async () => {
        for (const item of ready) {
          const probe = await probeState(files, root, item.entry.path)
          // A path that changed shape since the plan was read aborts the redo: the
          // applied paths are rolled back rather than left half-reapplied.
          if (probe.kind === 'conflict') throw new Error(`redo aborted: ${item.entry.path} is now ${probe.reason}`)
          const target = await files.resolve(item.entry.path, { cwd: root })
          try {
            if (item.bytes === undefined) await files.remove(target, undefined, undefined, restorePolicy(root))
            else await files.writeBytes(target, item.bytes, undefined, undefined, restorePolicy(root))
          } catch (error) {
            failing = [item.entry.path]
            throw error
          }
          options.observe?.(target, item.bytes === undefined ? 'absent' : 'present')
          applied.push({ path: item.entry.path, action: item.bytes === undefined ? 'removed' : 'restored' })
        }
      })
    } catch (error) {
      failure = error
    }

    if (failure !== undefined) {
      const rollbackFailed = await rollBack(files, root, recovery.files, applied, sessionId)
      if (rollbackFailed.length === 0) await deleteUndoRecovery(options.journal.root, sessionId)
      throw new UndoApplyError(sessionId, failing, rollbackFailed, failure)
    }
    const restoration = await appendRestoration(
      sessionId,
      root,
      candidate.ofTurn,
      'redo',
      'all',
      recoveryFiles,
    )
    await options.journal.markRedone(sessionId, candidate.ofTurn)
    await deleteUndoRecovery(options.journal.root, sessionId)
    return { applied, conflicts, skipped, modeRestored: false, dryRun: false, restorationId: restoration.id }
  }

  const target: WorkspaceUndoTarget = {
    async undo(request: UndoTurnsRequest): Promise<UndoTurnsReport> {
      // Take the lock before the first await, so a turn opening now sees it, and
      // reject instead of queueing, so a duplicate request stays a clear error.
      const release = tryClaim(request.sessionId)
      if (release === undefined) {
        throw new UndoUnavailableError(request.sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
      }
      try {
        if (options.hasOpenTurn(request.sessionId)) {
          throw new UndoUnavailableError(request.sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
        }
        await target.ready()
        // A dry run must not touch disk: a pending plan is reported, never resumed.
        if (request.dryRun === true
          && (await readUndoRecoveries(options.journal.root)).some(entry => entry.sessionId === request.sessionId)) {
          throw new UndoUnavailableError(request.sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
        }
        // A leftover plan is finished here instead of forcing a restart: retryRecovery
        // either resumes and deletes its record or discards an unreadable one.
        const outcome = await retryRecovery(request.sessionId)
        if (outcome !== undefined) return reportAfterRecovery(request, outcome)
        return await annotateExternal(request, await run(request))
      } finally {
        release()
      }
    },

    async recoverPending(): Promise<number> {
      const task = recoverNow()
      recovery = task.then(() => {}, (error: unknown) => { options.warn?.(`undo recovery failed: ${String(error)}`) })
      await recovery
      return await task
    },

    async ready(): Promise<void> {
      await recovery
    },

    async claimTurn(sessionId: string): Promise<() => void> {
      return await claim(sessionId)
    },

    async retryRecovery(sessionId: string): Promise<UndoRecoveryOutcome | undefined> {
      return await retryRecovery(sessionId)
    },

    async redo(sessionId: string): Promise<UndoTurnsReport> {
      const release = tryClaim(sessionId)
      if (release === undefined) throw new UndoUnavailableError(sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
      try {
        if (options.hasOpenTurn(sessionId)) throw new UndoUnavailableError(sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
        await target.ready()
        // A pending plan is finished first: retryRecovery either resumes it or
        // discards an unreadable one, and the caller resends the request.
        const outcome = await retryRecovery(sessionId)
        if (outcome !== undefined) {
          throw new UndoUnavailableError(sessionId, UNDO_REASON_UNDO_IN_PROGRESS)
        }
        return await redo(sessionId)
      } finally {
        release()
      }
    },

    async timeline(sessionId: string): Promise<WorkspaceUndoTimeline> {
      const records = await options.journal.list(sessionId)
      return {
        turns: records.map(record => ({
          turn: record.turn,
          ...record.undone === undefined ? {} : { undone: record.undone },
          ...record.sealed && record.entries.length === 0 ? { empty: true as const } : {},
        })),
        restorations: await options.journal.restorations(sessionId),
      }
    },
  }

  /** Report a recovery that finished before the request could start. */
  function reportAfterRecovery(request: UndoTurnsRequest, outcome: UndoRecoveryOutcome): UndoTurnsReport {
    options.warn?.(`undo for "${request.sessionId}" finished a pending recovery instead of running`)
    return {
      applied: [],
      conflicts: [],
      skipped: 0,
      modeRestored: false,
      dryRun: request.dryRun ?? false,
      recovered: outcome,
    }
  }

  /**
   * Attach the watcher's latest observation to each conflict it can explain. A
   * failure to read the timeline leaves the report unchanged: the annotation
   * explains a conflict, it never decides one.
   */
  async function annotateExternal(request: UndoTurnsRequest, result: UndoTurnsReport): Promise<UndoTurnsReport> {
    if (options.externalChanges === undefined || result.conflicts.length === 0) return result
    let latest: ReadonlyMap<string, UndoConflictExternal>
    try {
      // The turn exists: the undo that produced this report selected it.
      /* v8 ignore next -- the selected turn was read moments ago; the default only guards a record deleted in between */
      const since = (await options.journal.read(request.sessionId, request.fromTurn))?.startedAt ?? 0
      latest = await options.externalChanges(request.sessionId, since)
    } catch (error) {
      options.warn?.(`external change timeline unavailable for undo conflicts: ${String(error)}`)
      return result
    }
    const explained = new Set([UNDO_REASON_CONFLICT, UNDO_REASON_RECREATED, UNDO_REASON_SHELL_ORIGIN_UNKNOWN])
    return {
      ...result,
      conflicts: result.conflicts.map((conflict) => {
        const external = explained.has(conflict.reason) ? latest.get(externalKey(conflict.path)) : undefined
        return external === undefined ? conflict : { ...conflict, external }
      }),
    }
  }

  /** Run one validated undo under the session lock. */
  async function run(request: UndoTurnsRequest): Promise<UndoTurnsReport> {
    // A path-scoped review selects from the pending plan, never from an earlier
    // partial undo's conflict list; combining both would make the filter ambiguous.
    const requested = request.paths === undefined
      ? undefined
      : new Set(request.paths.map(normalizeJournalPath))
    const retry = requested === undefined && request.retryConflicts === true
    const records = retry
      ? await retrySelection(request.sessionId, request.fromTurn)
      : await selection(request.sessionId, request.fromTurn, request.allowLimited ?? false)
    // A retry reconsiders only the paths the earlier partial undo reported.
    const retried = retry ? new Set(records.flatMap(record => record.undone?.conflicts ?? [])) : undefined
    const root = records[0]?.root as string
    const files = required()
    const force = request.force ?? false
    const partial = request.partial ?? false
    const dryRun = request.dryRun ?? false
    const untracked = [...new Set(records.flatMap(record => record.untrackedTools ?? []))]
    const coverage = [...new Set(records.flatMap(record => record.coverage ?? []))]
    // Every report names the tools and coverage gaps the selected turns did not
    // cover, so a client can say what an undo leaves behind.
    const report = (fields: Pick<UndoTurnsReport, 'applied' | 'conflicts' | 'skipped'>): UndoTurnsReport => ({
      ...fields,
      ...totalDelta(fields.applied),
      modeRestored: false,
      dryRun,
      ...untracked.length === 0 ? {} : { untracked },
      ...coverage.length === 0 ? {} : { coverage },
    })

    const collected = new Map<string, { oldest: JournalEntry; newest: JournalEntry; broken: boolean; shellObserved: boolean }>()
    for (const record of records) {
      for (const entry of record.entries) {
        if (retried !== undefined && !retried.has(entry.path)) continue
        const previous = collected.get(entry.path)
        if (previous === undefined) {
          collected.set(entry.path, { oldest: entry, newest: entry, broken: false, shellObserved: entry.origin === 'shell-comparison' })
          continue
        }
        const chained = entry.existedBefore === (previous.newest.afterHash !== undefined)
          && entry.beforeHash === previous.newest.afterHash
        collected.set(entry.path, {
          oldest: previous.oldest, newest: entry, broken: previous.broken || !chained,
          shellObserved: previous.shellObserved || entry.origin === 'shell-comparison',
        })
      }
    }
    const planned = [...collected.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, { oldest, newest, broken, shellObserved }]) => planFile(path, oldest, newest, broken, shellObserved))

    const conflicts: UndoConflict[] = []
    const ready: PlannedFile[] = []
    const allReady: PlannedFile[] = []
    const recoveryFiles: UndoRecoveryRecord['files'][number][] = []
    // One read per path, kept as hash plus version only: content never stays in memory.
    const known = new Map<string, KnownState>()
    /** Measured line changes per selected path, keyed the same way as {@link known}. */
    const deltas = new Map<string, MeasuredDelta>()
    let skipped = 0
    const candidates: PlannedFile[] = []
    for (const plan of planned) {
      if (plan.brokenChain && !force) {
        conflicts.push({ path: plan.path, reason: UNDO_REASON_MODIFIED_BETWEEN_TURNS })
        continue
      }
      if (plan.action === 'restored' && plan.targetHash === undefined) {
        conflicts.push({ path: plan.path, reason: UNDO_REASON_PRIOR_UNAVAILABLE })
        continue
      }
      candidates.push(plan)
    }
    for (let start = 0; start < candidates.length; start += BLOB_CONCURRENCY) {
      const batch = candidates.slice(start, start + BLOB_CONCURRENCY)
      const settled = await Promise.all(batch.map(async (plan) => {
        const current = await readState(files, root, plan.path)
        // A path already at its target needs no write and is not a conflict.
        // This is what a later undo sees after a per-file review restored it.
        const atTarget = plan.action === 'restored'
          ? current.kind === 'file' && current.hash === plan.targetHash
          : current.kind === 'absent'
        if (atTarget) return { plan, skipped: true as const }
        const conflict = judge(plan, current, force)
        if (conflict !== undefined) return { plan, conflict }
        const selected = requested === undefined || requested.has(plan.path)
        const currentHash = selected && current.kind === 'file'
          ? await options.journal.storeBlob(request.sessionId, current.bytes)
          : null
        // Measured before the bytes are dropped: both sides are in hand here.
        // Only a plan states counts; an apply reports what it wrote, and paying
        // one prior-blob read per path inside the atomic write sequence is not
        // work the caller asked for.
        const delta = selected && dryRun ? await measureDelta(request.sessionId, plan, current) : undefined
        const state: KnownState = current.kind === 'file'
          ? { kind: 'file', hash: current.hash, version: current.version, size: current.size }
          : { kind: 'absent' }
        return selected
          ? {
            plan,
            state,
            delta,
            file: { path: plan.path, action: plan.action, targetHash: plan.targetHash ?? null, currentHash },
          }
          : { plan, state }
      }))
      for (const entry of settled) {
        if ('conflict' in entry) {
          conflicts.push(entry.conflict)
          continue
        }
        if ('skipped' in entry) {
          skipped += 1
          continue
        }
        allReady.push(entry.plan)
        if ('file' in entry) {
          known.set(entry.plan.path, entry.state)
          if (entry.delta !== undefined) deltas.set(entry.plan.path, entry.delta)
          ready.push(entry.plan)
          recoveryFiles.push(entry.file)
        }
      }
    }

    // The turns are consumed only when the selection covers every path that
    // still needs a write. A skipped path is already at its target and cannot
    // block a later review from finishing the turn.
    const visibleConflicts = requested === undefined
      ? conflicts
      : conflicts.filter(conflict => requested.has(conflict.path))
    const consume = requested === undefined
      || (requested.size > 0
        && allReady.every(plan => requested.has(plan.path))
        && conflicts.every(conflict => requested.has(conflict.path)))
    if (dryRun) {
      if (visibleConflicts.length > 0 || skipped > 0) options.warn?.(`undo dry run for "${request.sessionId}": ${visibleConflicts.length} conflict(s)`)
      // A plan states the counts it measured for each surviving path.
      const planned = ready.map(plan => ({
        path: plan.path, action: plan.action,
        ...plan.origin === undefined ? {} : { origin: plan.origin }, ...deltas.get(plan.path),
      }))
      return report({ applied: planned, conflicts: visibleConflicts, skipped })
    }
    // A conflicted plan leaves the workspace untouched unless the request accepts
    // a partial restore; forcing is the caller's explicit decision.
    if (visibleConflicts.length > 0 && !partial) {
      return report({ applied: [], conflicts: visibleConflicts, skipped })
    }
    const recovery: UndoRecoveryRecord = {
      version: 1,
      sessionId: request.sessionId,
      fromTurn: request.fromTurn,
      root,
      startedAt: now(),
      files: recoveryFiles,
      consume,
    }
    await writeUndoRecovery(options.journal.root, recovery)

    const applied: UndoRestoredFile[] = []
    let failing: readonly string[] = []
    let failure: unknown
    // Mutable through the `reject` closure, so the compiler cannot narrow it.
    const control = { aborted: false }
    const reject = (conflict: UndoConflict): void => {
      conflicts.push(conflict)
      // Without `partial`, the first write-phase conflict aborts the whole undo.
      if (!partial) control.aborted = true
    }
    try {
      await runWithSuppressedFsMutations(async () => {
        for (const plan of ready) {
          if (control.aborted) break
          const previous = known.get(plan.path) as CurrentState
          // Only the version matters here; the bytes are re-read only when the
          // version moved, so an unchanged file is read once for the whole undo.
          const probe = await probeState(files, root, plan.path)
          let current: CurrentState = previous
          if (probe.kind === 'conflict') {
            reject({ path: plan.path, reason: probe.reason, ...probe.detail === undefined ? {} : { detail: probe.detail } })
            continue
          }
          const unchanged = probe.kind === 'absent'
            ? previous.kind === 'absent'
            : previous.kind === 'file' && probe.version === previous.version
          if (!unchanged) {
            current = await readState(files, root, plan.path)
            const conflict = judge(plan, current, force)
            if (conflict !== undefined) {
              reject(conflict)
              continue
            }
          }
          try {
            await applyOne(files, root, plan, current, request.sessionId)
          } catch (error) {
            if (isStaleVersion(error)) {
              reject({ path: plan.path, reason: UNDO_REASON_CONFLICT })
              continue
            }
            failing = [plan.path]
            throw error
          }
          applied.push({
            path: plan.path, action: plan.action,
            ...plan.origin === undefined ? {} : { origin: plan.origin }, ...deltas.get(plan.path),
          })
        }
      })
    } catch (error) {
      failure = error
    }

    if (failure !== undefined) {
      const rollbackFailed = await rollBack(files, root, recovery.files, applied, request.sessionId)
      if (rollbackFailed.length === 0) await deleteUndoRecovery(options.journal.root, request.sessionId)
      throw new UndoApplyError(request.sessionId, failing, rollbackFailed, failure)
    }
    if (control.aborted) {
      const rollbackFailed = await rollBack(files, root, recovery.files, applied, request.sessionId)
      // A failed rollback leaves the workspace mixed: report it as a failure, never
      // as a clean conflict-only report, and keep the plan so it can be repaired.
      if (rollbackFailed.length > 0) {
        throw new UndoApplyError(request.sessionId, [], rollbackFailed, new Error('undo rollback failed after a write-phase conflict'))
      }
      await deleteUndoRecovery(options.journal.root, request.sessionId)
      return report({ applied: [], conflicts, skipped })
    }
    // `partial` accepts the restored paths and records the conflicted ones, so a
    // later retry reports `already-undone` instead of revisiting the same paths.
    // A path-scoped selection that leaves work behind keeps the turns pending.
    if (consume) {
      const restoration = await appendRestoration(
        request.sessionId,
        root,
        Math.max(...records.map(record => record.turn)),
        'undo',
        conflicts.length === 0 ? 'all' : 'partial',
        recoveryFiles,
      )
      await markUndone(records, conflicts, restoration.id, retry)
      await deleteUndoRecovery(options.journal.root, request.sessionId)
      return { ...report({ applied, conflicts: visibleConflicts, skipped }), restorationId: restoration.id }
    }
    // Nothing was consumed, so no state was reached and no restoration is claimed.
    await deleteUndoRecovery(options.journal.root, request.sessionId)
    return report({ applied, conflicts: visibleConflicts, skipped })
  }

  return target
}

/** The recovery basename, re-exported for callers that inspect a journal root. */
export { UNDO_RECOVERY_FILE }
