/** Chat-owned per-Session view state. */

/** Tool call identity as carried by Chat nodes. */
export type ToolCallId = string

/** Answer step recorded for a Turn that is still running and has no answer yet. */
export const LIVE_ANSWER_STEP = -1

/** One manually expanded Turn answer generation. */
export interface TurnProcessViewEntry {
  readonly turn: number
  readonly answerStep: number
}

/** Per-Session state shared only by the Chat view and details surface. */
export interface ChatStoreState {
  turnProcesses: TurnProcessViewEntry[]
  /** Activity group ids (first member node key) the reader expanded or that opened on failure. */
  openActivityGroups: string[]
}
