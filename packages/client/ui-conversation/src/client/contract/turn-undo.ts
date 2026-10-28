/**
 * The in-tab undo marker a Conversation composes: which of a Session's turns
 * this browser tab restored, so a turn footer, a stats pill, and a checkpoint
 * row answer without a second Host read, and every reader re-renders when an
 * undo or a redo lands.
 *
 * The durable record is the Host's change journal — its restoration timeline
 * says which turns an undo consumed and which a redo re-applied. Chat owns the
 * implementation and provides it here; any other plugin (the Trajectory view's
 * redo, for one) reaches it through the context instead of importing Chat.
 */
export interface TurnUndoMarkers {
  /**
   * Record that a Session's turns were undone.
   * @param sessionId - Session whose workspace was restored.
   * @param range - inclusive one-based turn range the undo covered.
   */
  markUndone(sessionId: string, range: { readonly from: number; readonly through: number }): void
  /**
   * Record that the newest undo was re-applied.
   * @param sessionId - Session whose workspace moved forward again.
   * @returns whether a range was dropped, i.e. whether this tab showed anything undone.
   */
  markRedone(sessionId: string): boolean
  /**
   * Whether a turn is undone in this tab.
   * @param sessionId - Session that owns the turn.
   * @param turn - one-based turn number.
   * @returns true when a recorded range covers the turn.
   */
  isUndone(sessionId: string, turn: number): boolean
  /**
   * Re-render the caller whenever a range is recorded or dropped.
   * @returns the current revision, which changes on every recorded or dropped range.
   */
  useRevision(): number
  /** Forget every recorded range.
   * @returns nothing; tests and session resets call it. */
  reset(): void
}

declare module '@eddym06/cordis' {
  interface Context {
    /** Optional in-tab undo marker, provided by the Chat plugin. */
    turnUndoMarkers: TurnUndoMarkers
  }
}
