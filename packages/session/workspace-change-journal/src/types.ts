/**
 * Vocabulary for the per-turn workspace change journal: storage limits, the
 * prior-state union a capture records, journaled entries, turn records, and the
 * machine-readable reasons a turn cannot be undone.
 * @module @eddym06/traceagent-workspace-change-journal/types
 */

import type { mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'

/** Default cap on one captured file, in bytes (32 MiB). */
export const DEFAULT_MAX_FILE_BYTES = 32 * 1024 ** 2

/** Default cap on distinct files one turn may journal (2000). */
export const DEFAULT_MAX_FILES_PER_TURN = 2_000

/** Default cap on stored prior bytes for one session, in bytes (1 GiB). */
export const DEFAULT_MAX_BYTES_PER_SESSION = 1024 ** 3

/** Most tool names one turn records; later names are dropped. */
export const MAX_UNTRACKED_TOOLS_PER_TURN = 20

/**
 * A turn hit a configured limit. The mutation proceeded, so the turn stays
 * visible, but it cannot be restored completely.
 */
export const CHANGE_JOURNAL_LIMIT = 'change-journal-limit'

/** A turn file was unreadable or malformed, so the turn cannot be restored. */
export const CHANGE_JOURNAL_CORRUPT = 'change-journal-corrupt'

/** Sealing ran without a reader for the post-turn file state. */
export const CHANGE_JOURNAL_AFTER_UNREADABLE = 'after-state-unavailable'

/**
 * The process that opened the turn died before sealing it. The mutations it
 * already recorded stay restorable, but nothing after the last capture is.
 */
export const CHANGE_JOURNAL_INTERRUPTED = 'interrupted'

/** Sealing could not read one journaled path. */
export const CHANGE_JOURNAL_AFTER_READ_FAILED = 'after-state-read-failed'

/** Storage caps for one journal root. */
export interface ChangeJournalLimits {
  /** Largest file, in bytes, whose prior content is stored; larger files proceed unrecorded. */
  maxFileBytes?: number
  /** Most distinct files one turn records; later captures proceed unrecorded. */
  maxFilesPerTurn?: number
  /** Most prior bytes stored for one session; later captures proceed unrecorded. */
  maxBytesPerSession?: number
}

/** Validated limits with every field present. */
export type ResolvedChangeJournalLimits = Readonly<Required<ChangeJournalLimits>>

/**
 * Judge journal limits once, at construction.
 * @param config - raw limits; omission uses the documented defaults.
 * @param path - prefix naming the configuration location in thrown messages.
 * @returns the frozen, fully resolved limits.
 * @throws when a limit is not a positive number, or the file count is not an integer.
 */
export function resolveChangeJournalLimits(
  config: ChangeJournalLimits | undefined,
  path: string,
): ResolvedChangeJournalLimits {
  const resolved = {
    maxFileBytes: config?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    maxFilesPerTurn: config?.maxFilesPerTurn ?? DEFAULT_MAX_FILES_PER_TURN,
    maxBytesPerSession: config?.maxBytesPerSession ?? DEFAULT_MAX_BYTES_PER_SESSION,
  }
  if (!Number.isFinite(resolved.maxFileBytes) || resolved.maxFileBytes <= 0) {
    throw new Error(`${path}.maxFileBytes must be a positive number`)
  }
  if (!Number.isInteger(resolved.maxFilesPerTurn) || resolved.maxFilesPerTurn <= 0) {
    throw new Error(`${path}.maxFilesPerTurn must be a positive integer`)
  }
  if (!Number.isFinite(resolved.maxBytesPerSession) || resolved.maxBytesPerSession <= 0) {
    throw new Error(`${path}.maxBytesPerSession must be a positive number`)
  }
  return Object.freeze(resolved)
}

/** Prior state of one path, read immediately before a filesystem mutation. */
export type PriorFileState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'file'; readonly bytes: Uint8Array; readonly mode?: number }
  | { readonly kind: 'too-large'; readonly size: number }

/** One file touched since the turn began. */
export interface JournalEntry {
  /** Path relative to the turn's logical root, with `/` separators. */
  readonly path: string
  /** A comparison observed this change around a shell call; its writer is not verified. */
  readonly origin?: 'shell-comparison'
  /** Whether the file existed when the turn first touched it. */
  readonly existedBefore: boolean
  /** SHA-256 of the prior bytes; absent when the file was absent or the capture hit a limit. */
  readonly beforeHash?: string
  /** POSIX permission bits observed with the prior bytes. */
  readonly mode?: number
  /** SHA-256 of the file at seal time; absent when the file was absent then or the read failed. */
  readonly afterHash?: string
  /** Byte size of the prior content; `0` when the file did not exist. */
  readonly size: number
}

/** Durable record of one journaled turn. */
export interface JournalTurnRecord {
  /** Record format version. */
  readonly version: 1
  /** Session that owns the turn. */
  readonly sessionId: string
  /** Absolute logical workspace root every entry path is relative to. */
  readonly root: string
  /** One-based turn index. */
  readonly turn: number
  /** Wall-clock time the turn opened. */
  readonly startedAt: number
  /** Wall-clock time the turn sealed. */
  readonly sealedAt?: number
  /** Whether `seal` finished; an open turn cannot be undone. */
  readonly sealed: boolean
  /** Machine-readable reasons the turn cannot be restored completely. */
  readonly limits: readonly string[]
  /** Files the turn touched, in first-capture order. */
  readonly entries: readonly JournalEntry[]
  /** Tools the turn ran that may change files outside the journal, deduplicated and capped. */
  readonly untrackedTools?: readonly string[]
  /**
   * Coverage gaps the tracker saw during the turn, such as another program
   * changing a path the turn touched. They never block an undo; a client shows
   * them before it restores anything.
   */
  readonly coverage?: readonly string[]
  /** Undo that consumed this turn; absent while the turn stays restorable. */
  readonly undone?: JournalUndoneMarker
}

/** Record of the undo operation that consumed one or more journaled turns. */
export interface JournalUndoneMarker {
  /** Wall-clock time the undo finished. */
  readonly at: number
  /** Whether every journaled entry was restored, or only the entries without conflicts. */
  readonly mode: 'all' | 'partial'
  /** Journal-relative paths left untouched, in report order. */
  readonly conflicts?: readonly string[]
  /**
   * Restoration record this undo registered, when the journal kept one.
   *
   * The marker names the state the workspace was put back to, so a reader can
   * follow the turn to its restoration. Absent on a record written before
   * restorations existed, and on an undo whose restoration could not be stored.
   */
  readonly restorationId?: string
}

/** One path a restoration wrote, with the state the turn left it in. */
export interface JournalRestorationEntry {
  /** Path relative to the turn's logical root, with `/` separators. */
  readonly path: string
  /** SHA-256 of the bytes the turn left, or `null` when it left the path absent. */
  readonly afterHash: string | null
}

/**
 * Durable record of one restoration: an undo that stepped the workspace back to
 * the state before a turn, or a redo that reapplied what the turn left.
 *
 * A restoration never rewrites a turn's captured bytes; it is an append-only
 * entry in the session's timeline that says which state the workspace was put
 * in, when, and from which turn.
 */
export interface JournalRestorationRecord {
  /** Record format version. */
  readonly version: 1
  /** Stable identity: `undo-<turn>-<ordinal>` or `redo-<turn>-<ordinal>`. */
  readonly id: string
  /** Session that owns the restoration. */
  readonly sessionId: string
  /** Absolute logical workspace root the entry paths are relative to. */
  readonly root: string
  /** Wall-clock time the restoration finished. */
  readonly at: number
  /** One-based turn index this restoration reversed (`undo`) or reapplied (`redo`). */
  readonly ofTurn: number
  /** Whether the workspace stepped back to the state before the turn, or forward to the state after it. */
  readonly kind: 'undo' | 'redo'
  /** Whether every planned path was restored, or only the paths without conflicts. */
  readonly mode: 'all' | 'partial'
  /** Paths this restoration wrote, with the state the turn left them in. */
  readonly entries: readonly JournalRestorationEntry[]
}

/** Result of one capture. */
export interface CaptureResult {
  /** Whether this call added the path; a repeated or over-limit capture records nothing. */
  readonly recorded: boolean
}

/** Inputs for {@link ChangeJournalTurn.seal}. */
export interface SealOptions {
  /**
   * Reads one journaled path's current state, relative to the turn's logical
   * root. Omit only when the caller cannot read the workspace; the turn then
   * records that its after state is unavailable.
   */
  readonly read?: (path: string) => Promise<PriorFileState>
  /** Coverage gaps to keep in the sealed record, deduplicated. */
  readonly coverage?: readonly string[]
}

/** One open turn. */
export interface ChangeJournalTurn {
  /** Session that owns the turn. */
  readonly sessionId: string
  /** One-based turn index. */
  readonly turn: number
  /** Absolute logical workspace root every entry path is relative to. */
  readonly root: string
  /** Whether a limit already prevents a complete restore. */
  readonly limited: boolean
  /**
   * Record the prior state of `path`. The first capture for a path wins; later
   * captures return `recorded: false` without invoking `prior`.
   * @param path - path relative to the turn's logical root.
   * @param prior - the prior state, or a reader invoked while this path holds the capture slot.
   * @returns whether the path was recorded by this call.
   */
  capture(path: string, prior: PriorFileState | (() => Promise<PriorFileState>), options?: { origin?: 'shell-comparison' }): Promise<CaptureResult>
  /**
   * Record that a tool that may change files outside the journal ran during this
   * turn, so a later undo can name what the turn did not cover.
   * @param name - model-facing tool name.
   */
  noteUntracked(name: string): Promise<void>
  /**
   * Finish the turn and record every journaled path's after hash.
   * @param options - reader for the current workspace state.
   * @returns the sealed record; repeated calls return the same record.
   */
  seal(options?: SealOptions): Promise<JournalTurnRecord>
}

/** Durable change journal for one root. */
export interface ChangeJournal {
  /** Absolute directory holding every session's journal. */
  readonly root: string
  /**
   * Open or resume a turn.
   * @param sessionId - stable session identifier.
   * @param turn - one-based turn index.
   * @param logicalRoot - absolute workspace root entry paths are relative to.
   * @returns the turn handle.
   */
  begin(sessionId: string, turn: number, logicalRoot: string): Promise<ChangeJournalTurn>
  /**
   * Read every turn recorded for a session, oldest first. Corrupt or open turns
   * are returned with their limits instead of throwing.
   * @param sessionId - stable session identifier.
   * @returns the recorded turns.
   */
  list(sessionId: string): Promise<readonly JournalTurnRecord[]>
  /**
   * Read one turn.
   * @param sessionId - stable session identifier.
   * @param turn - one-based turn index.
   * @returns the record, a corrupt-record marker, or `undefined` when no file exists.
   */
  read(sessionId: string, turn: number): Promise<JournalTurnRecord | undefined>
  /**
   * Read stored prior bytes.
   * @param sessionId - stable session identifier.
   * @param hash - SHA-256 of the bytes.
   * @returns the bytes, or `undefined` when the blob is absent.
   */
  readBlob(sessionId: string, hash: string): Promise<Uint8Array | undefined>
  /**
   * Store bytes once under their digest, so an undo can roll back to them.
   * @param sessionId - stable session identifier.
   * @param bytes - complete content to keep.
   * @returns the SHA-256 the bytes are stored under.
   */
  storeBlob(sessionId: string, bytes: Uint8Array): Promise<string>
  /**
   * Record that an undo consumed one turn, making a second undo reject.
   * @param sessionId - stable session identifier.
   * @param turn - one-based turn index.
   * @param marker - when the undo finished and how complete it was.
   * @param options - `replace` rewrites the marker of an already-undone turn instead of rejecting.
   * @returns the updated record.
   * @throws when the turn is missing, corrupt, open without the interrupted limit, or
   *   already undone without `replace`.
   */
  markUndone(
    sessionId: string,
    turn: number,
    marker: JournalUndoneMarker,
    options?: { readonly replace?: boolean },
  ): Promise<JournalTurnRecord>
  /**
   * Delete every turn and blob recorded for a session.
   * @param sessionId - stable session identifier.
   */
  removeSession(sessionId: string): Promise<void>
  /**
   * Append one restoration to the session timeline.
   *
   * Recording the same id twice with the same content is a no-op, so a retry
   * after a crash between the restore and the undo marker cannot duplicate it.
   * @param record - the restoration to keep.
   * @returns the stored record, which is the existing one when the id repeats.
   */
  recordRestoration(record: JournalRestorationRecord): Promise<JournalRestorationRecord>
  /**
   * Read every restoration recorded for a session, oldest first.
   * @param sessionId - stable session identifier.
   * @returns the recorded restorations; an unreadable one is skipped.
   */
  restorations(sessionId: string): Promise<readonly JournalRestorationRecord[]>
  /**
   * Clear the undone marker of one turn, so it can be undone again after a redo.
   * @param sessionId - stable session identifier.
   * @param turn - one-based turn index.
   * @returns the updated record.
   * @throws when the turn is missing or corrupt.
   */
  markRedone(sessionId: string, turn: number): Promise<JournalTurnRecord>
  /**
   * Mark every turn a previous process left unsealed with the
   * {@link CHANGE_JOURNAL_INTERRUPTED} limit, so an undo reports an interrupted
   * turn instead of an open one. Runs at startup and is idempotent.
   * @returns how many turn records it marked.
   */
  sweepInterrupted(): Promise<number>
}

/**
 * Filesystem calls a journal performs. Substituting them lets a test reach
 * backend failures that the host filesystem does not reproduce on demand.
 */
export interface ChangeJournalFileOperations {
  /** Create a directory, including missing parents. */
  readonly mkdir: typeof mkdir
  /** Read a whole file. */
  readonly readFile: typeof readFile
  /** List a directory. */
  readonly readdir: typeof readdir
  /** Publish a temporary file under its final name. */
  readonly rename: typeof rename
  /** Delete a file or a directory tree. */
  readonly rm: typeof rm
  /** Read file metadata. */
  readonly stat: typeof stat
  /** Delete one file. */
  readonly unlink: typeof unlink
  /** Create a file. */
  readonly writeFile: typeof writeFile
}

/** Construction options for {@link createChangeJournal}. */
export interface ChangeJournalConfig {
  /** Directory holding every session's journal; the caller places it under the data home. */
  readonly root: string
  /** Storage caps; omission uses the documented defaults. */
  readonly limits?: ChangeJournalLimits
  /** Clock used for record timestamps and orphan-temp cleanup; defaults to `Date.now`. */
  readonly now?: () => number
  /** Filesystem calls; omission uses the host filesystem. */
  readonly files?: ChangeJournalFileOperations
}

/**
 * Whether a sealed turn can be restored completely.
 * @param record - the turn record.
 * @returns true when the turn sealed without recording a limit.
 */
export function isUndoable(record: JournalTurnRecord): boolean {
  return record.sealed && record.limits.length === 0
}

/** A file the undo restored to its prior content. */
export interface UndoRestoredFile {
  /** Path relative to the turn's logical root, with `/` separators. */
  readonly path: string
  /** Whether the undo wrote prior content or removed a file the turn created. */
  readonly action: 'restored' | 'removed'
  /** At least one change was observed during shell execution; the writer is unknown. */
  readonly origin?: 'shell-comparison'
  /**
   * Lines the undone turns added to this path, when both sides could be read as
   * text within the counting limits; absent for a binary or oversized side.
   */
  readonly linesAdded?: number
  /** Lines the undone turns removed from this path, under the same condition. */
  readonly linesRemoved?: number
}

/** A journaled path the undo left untouched. */
export interface UndoConflict {
  /** Path relative to the turn's logical root, with `/` separators. */
  readonly path: string
  /** Why the path was left untouched; see the documented reason constants. */
  readonly reason: string
  /** Backend code or size that explains the reason, when one is available. */
  readonly detail?: string
  /**
   * Latest change the external watcher saw on this path since the selected turns
   * began, when the watcher ran. It explains a `content-changed`, `recreated` or
   * `shell-origin-unknown` conflict; it never identifies the writer.
   */
  readonly external?: UndoConflictExternal
}

/** The watcher observation attached to an {@link UndoConflict}. */
export interface UndoConflictExternal {
  /** Wall-clock time the watcher observed the change. */
  readonly at: number
  /** What the watcher concluded about the path. */
  readonly change: 'created' | 'modified' | 'changed' | 'deleted' | 'type-changed'
  /** What the agent was doing at that moment. */
  readonly phase: 'idle' | 'tool' | 'shell'
}

/** Request to restore the workspace to its state before a suffix of turns. */
export interface UndoTurnsRequest {
  /** Session whose journal supplies both the paths and the prior bytes. */
  readonly sessionId: string
  /** Lowest one-based turn to undo; that turn and every later recorded turn are undone. */
  readonly fromTurn: number
  /**
   * Journal-relative paths to restore instead of the complete plan. An apply
   * that leaves a path needing a write out does not consume the turns, so the
   * kept paths stay restorable. Unsafe paths are rejected.
   */
  readonly paths?: readonly string[]
  /** Report the plan without writing anything (default false). */
  readonly dryRun?: boolean
  /** Restore over a path the user changed after the turn (default false). */
  readonly force?: boolean
  /**
   * Restore the paths without conflicts and report the rest, instead of leaving
   * the workspace untouched when any path conflicts (default false).
   */
  readonly partial?: boolean
  /** Accept turns whose journal hit a storage limit, restoring the entries it kept (default false). */
  readonly allowLimited?: boolean
  /**
   * Retry only the paths an earlier `partial` undo left in conflict, on turns it
   * already consumed (default false). The selected turns must all be marked
   * `undone` with `mode: 'partial'`.
   */
  readonly retryConflicts?: boolean
}

/** Result of finishing a pending recovery plan on demand. */
export interface UndoRecoveryOutcome {
  /** Whether a plan was resumed; false when an unreadable one was discarded. */
  readonly resumed: boolean
  /** Paths the recovered plan left untouched. */
  readonly conflicts: readonly UndoConflict[]
}

/** Result of one undo request. */
export interface UndoTurnsReport {
  /** Files the undo restored or removed; with `dryRun`, the files it would touch. */
  readonly applied: readonly UndoRestoredFile[]
  /** Journaled paths left untouched, with the reason each was skipped. */
  readonly conflicts: readonly UndoConflict[]
  /** Entries with no restorable prior state, excluded from `applied` and `conflicts`. */
  readonly skipped: number
  /** Lines the undone turns added across `applied`, absent when none was measurable. */
  readonly totalLinesAdded?: number
  /** Lines the undone turns removed across `applied`, absent when none was measurable. */
  readonly totalLinesRemoved?: number
  /** Whether POSIX permission bits were restored; false because the filesystem seam exposes no chmod. */
  readonly modeRestored: boolean
  /** Whether this report describes a plan instead of applied changes. */
  readonly dryRun: boolean
  /** Tools the selected turns ran that may change files outside the journal. */
  readonly untracked?: readonly string[]
  /** Coverage gaps the selected turns recorded, such as a concurrent change by another program. */
  readonly coverage?: readonly string[]
  /** Restoration this undo registered in the session timeline, when the journal could store it. */
  readonly restorationId?: string
  /**
   * Set when a pending recovery ran instead of the request: the caller must
   * resend the request, because this report describes the recovered plan.
   */
  readonly recovered?: UndoRecoveryOutcome
}

/** The current workspace disagrees with the journal in a way the request forbade. */
export const UNDO_REASON_CONFLICT = 'content-changed'

/** The turn created the file, but it exists again with other content. */
export const UNDO_REASON_RECREATED = 'recreated'

/** A shell comparison cannot prove that a newly observed file was created by the shell. */
export const UNDO_REASON_SHELL_ORIGIN_UNKNOWN = 'shell-origin-unknown'

/** The destination path, or one of its parents, is a symbolic link today. */
export const UNDO_REASON_SYMLINK = 'symlink'

/** The destination exists but is not a regular file. */
export const UNDO_REASON_NOT_A_FILE = 'not-a-file'

/** The journal stored no prior content for this path. */
export const UNDO_REASON_PRIOR_UNAVAILABLE = 'prior-unavailable'

/** The current file exceeds the configured per-file size cap. */
export const UNDO_REASON_TOO_LARGE = 'too-large'

/** The journal holds no sealed in-place turn for the requested prefix. */
export const UNDO_REASON_NOT_IN_PLACE = 'not-in-place'

/** `fromTurn` is not a turn this journal recorded. */
export const UNDO_REASON_TURN_UNKNOWN = 'turn-unknown'

/** The requested prefix includes a turn that has not sealed. */
export const UNDO_REASON_TURN_OPEN = 'turn-open'

/** The requested prefix includes a turn a dead process left unsealed. */
export const UNDO_REASON_TURN_INTERRUPTED = 'turn-interrupted'

/** The requested prefix includes an unreadable turn record. */
export const UNDO_REASON_TURN_CORRUPT = 'turn-corrupt'

/** The requested prefix includes a turn whose after state could not be read. */
export const UNDO_REASON_TURN_UNAVAILABLE = 'turn-unavailable'

/** The requested prefix includes a turn that hit a storage limit. */
export const UNDO_REASON_TURN_PARTIAL = 'turn-partial'

/** An earlier undo already consumed every turn in the requested range. */
export const UNDO_REASON_ALREADY_UNDONE = 'already-undone'

/** A conflict retry named turns an earlier undo did not consume with `mode: 'partial'`. */
export const UNDO_REASON_NOT_PARTIAL = 'not-partial'

/** The requested range mixes undone turns with restorable ones. */
export const UNDO_REASON_UNDONE_IN_RANGE = 'undone-in-range'

/** Another undo for this session is running, its recovery plan is pending, or a turn is opening its journal. */
export const UNDO_REASON_UNDO_IN_PROGRESS = 'undo-in-progress'

/** A consecutive pair of selected turns disagrees about the content between them. */
export const UNDO_REASON_MODIFIED_BETWEEN_TURNS = 'modified-between-turns'

/** The current state could not be read at all, so no judgement is possible. */
export const UNDO_REASON_UNREADABLE = 'unreadable'

/** The restore aborted after writing part of the plan; every applied file was rolled back. */
export const UNDO_REASON_APPLY_FAILED = 'apply-failed'

/** No restoration is available to reapply: nothing was undone, or the undone turn was already redone. */
export const UNDO_REASON_NOTHING_TO_REDO = 'nothing-to-redo'

/** The bytes a redo needs are no longer in the journal. */
export const UNDO_REASON_REDO_UNAVAILABLE = 'redo-unavailable'

/** One turn in the session's restoration timeline. */
export interface UndoTimelineTurn {
  /** One-based turn index. */
  readonly turn: number
  /** The undo marker that consumed it, when one did. */
  readonly undone?: JournalUndoneMarker
  /** The turn finished with no file recorded, so undoing it would restore nothing. */
  readonly empty?: true
}

/** The session's restoration timeline: which turns were consumed, and the restorations that did it. */
export interface WorkspaceUndoTimeline {
  /** Every recorded turn, oldest first, with its undo marker when it has one. */
  readonly turns: readonly UndoTimelineTurn[]
  /** Every restoration, oldest first. */
  readonly restorations: readonly JournalRestorationRecord[]
}

/** Host service that restores an in-place session's workspace from its change journal. */
export interface WorkspaceUndoTarget {
  /**
   * Restore the workspace to its state before `throughTurn`, or report the plan.
   * @param request - session, turn prefix, and the dry-run, force, partial,
   *   allow-limited, and retry-conflicts switches.
   * @returns the applied files, the conflicts, and the skipped count.
   * @throws `UndoUnavailableError` when the journal cannot describe a restorable prefix,
   *   or `UndoApplyError` after a failed restore rolled back every applied file.
   */
  undo(request: UndoTurnsRequest): Promise<UndoTurnsReport>
  /**
   * Finish or roll back an undo that a previous process abandoned mid-restore.
   * @returns how many pending recovery journals were resolved.
   */
  recoverPending(): Promise<number>
  /**
   * Resolve once the startup recovery sweep finished. A failure is logged, not
   * thrown, so callers can await this without blocking a session on a bad plan.
   */
  ready(): Promise<void>
  /**
   * Take this session's undo lock for a turn that is opening its journal. An
   * in-flight undo hands ownership over inside its own release, so no undo can
   * start between the wait and the caller's registration of the turn.
   * @param sessionId - session opening a turn.
   * @returns the release function; call it once the turn is registered.
   */
  claimTurn(sessionId: string): Promise<() => void>
  /**
   * Finish this session's pending recovery plan now.
   * @param sessionId - session whose recovery record to resume.
   * @returns the outcome, or `undefined` when no plan was pending.
   */
  retryRecovery(sessionId: string): Promise<UndoRecoveryOutcome | undefined>
  /**
   * Reapply what the newest undone turn left, and clear its marker.
   *
   * The bytes come from the restoration the undo registered, so a redo never
   * needs a second copy of the turn's after state.
   * @param sessionId - session whose last undo to reverse.
   * @returns the applied files and the restoration the redo registered.
   * @throws `UndoUnavailableError` when no undone turn can be reapplied, or
   *   `UndoApplyError` after a failed redo rolled back every applied file.
   */
  redo(sessionId: string): Promise<UndoTurnsReport>
  /**
   * Read the session's restoration timeline.
   * @param sessionId - session whose turns and restorations to read.
   * @returns the turns with their undo markers and every restoration.
   */
  timeline(sessionId: string): Promise<WorkspaceUndoTimeline>
}
