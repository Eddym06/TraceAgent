/**
 * Errors an undo target raises for the two outcomes a caller must tell apart:
 * a turn prefix the journal cannot restore, and a restore that failed after
 * rolling every applied path back.
 * @module @eddym06/traceagent-workspace-change-journal/undo
 */

/** The journal cannot describe a restorable prefix of the requested session. */
export class UndoUnavailableError extends Error {
  /**
   * @param sessionId - session whose journal was asked to restore.
   * @param reason - documented `UNDO_REASON_*` naming why the prefix is not restorable.
   */
  constructor(readonly sessionId: string, readonly reason: string) {
    super(`undo unavailable for session "${sessionId}": ${reason}`)
    this.name = 'UndoUnavailableError'
  }
}

/** A restore aborted after its first failure; every applied path was rolled back or reported. */
export class UndoApplyError extends Error {
  /**
   * @param sessionId - session whose journal was restoring.
   * @param failed - journal-relative paths the backend rejected, in apply order.
   * @param rollbackFailed - paths whose rollback also failed, so the recovery plan stays on disk.
   * @param cause - the backend error for the first rejected path.
   */
  constructor(
    readonly sessionId: string,
    readonly failed: readonly string[],
    readonly rollbackFailed: readonly string[],
    override readonly cause: unknown,
  ) {
    super(`undo failed for session "${sessionId}"; rejected: ${failed.join(', ')}; rollback failed: ${rollbackFailed.join(', ')}`)
    this.name = 'UndoApplyError'
  }
}
