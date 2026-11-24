/**
 * Per-turn change journal for in-place sessions: records prior file bytes so a
 * later undo can restore a real workspace without copying it.
 * @module @eddym06/traceagent-workspace-change-journal
 */

export { createChangeJournal, HOST_JOURNAL_FILES, isSafeJournalPath, JournalUndoneError, normalizeJournalPath } from './journal.ts'
export {
  deleteUndoRecovery,
  parseUndoRecovery,
  readUndoRecoveries,
  UNDO_RECOVERY_FILE,
  writeUndoRecovery,
} from './recovery.ts'
export type { UndoRecoveryFile, UndoRecoveryRecord } from './recovery.ts'
export {
  createExternalTimeline,
  DEFAULT_MAX_EXTERNAL_RECORDS,
  EXTERNAL_TIMELINE_DIRECTORY,
  EXTERNAL_TIMELINE_FILE,
  EXTERNAL_TIMELINE_VERSION,
  isExternalChangeRecord,
} from './external.ts'
export type {
  ExternalAppendResult,
  ExternalChangeKind,
  ExternalChangeRecord,
  ExternalEntryType,
  ExternalGapReason,
  ExternalHashSkip,
  ExternalPhase,
  ExternalTimeline,
  ExternalTimelineConfig,
  ExternalTimelineFiles,
  ExternalTimelineRead,
} from './external.ts'
export { UndoApplyError, UndoUnavailableError } from './undo.ts'
export {
  CHANGE_JOURNAL_AFTER_READ_FAILED,
  CHANGE_JOURNAL_AFTER_UNREADABLE,
  CHANGE_JOURNAL_CORRUPT,
  CHANGE_JOURNAL_INTERRUPTED,
  CHANGE_JOURNAL_LIMIT,
  DEFAULT_MAX_BYTES_PER_SESSION,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES_PER_TURN,
  isUndoable,
  MAX_UNTRACKED_TOOLS_PER_TURN,
  resolveChangeJournalLimits,
  UNDO_REASON_ALREADY_UNDONE,
  UNDO_REASON_APPLY_FAILED,
  UNDO_REASON_NOTHING_TO_REDO,
  UNDO_REASON_REDO_UNAVAILABLE,
  UNDO_REASON_CONFLICT,
  UNDO_REASON_MODIFIED_BETWEEN_TURNS,
  UNDO_REASON_NOT_A_FILE,
  UNDO_REASON_NOT_IN_PLACE,
  UNDO_REASON_NOT_PARTIAL,
  UNDO_REASON_PRIOR_UNAVAILABLE,
  UNDO_REASON_RECREATED,
  UNDO_REASON_SHELL_ORIGIN_UNKNOWN,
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
} from './types.ts'
export type {
  CaptureResult,
  ChangeJournal,
  ChangeJournalConfig,
  ChangeJournalFileOperations,
  ChangeJournalLimits,
  ChangeJournalTurn,
  JournalEntry,
  JournalRestorationEntry,
  JournalRestorationRecord,
  JournalTurnRecord,
  JournalUndoneMarker,
  PriorFileState,
  ResolvedChangeJournalLimits,
  SealOptions,
  UndoConflict,
  UndoConflictExternal,
  UndoRecoveryOutcome,
  UndoRestoredFile,
  UndoTurnsReport,
  UndoTimelineTurn,
  WorkspaceUndoTimeline,
  UndoTurnsRequest,
  WorkspaceUndoTarget,
} from './types.ts'
