/**
 * How the latest turn treated the session's workspace, read from the turn
 * boundary events the log already carries: an isolated copy with a checkpoint
 * (rewindable), a run in place because the workspace was too large or isolation
 * is off, or a run whose checkpoint could not be taken.
 */
import type { TurnLocation } from '@eddym06/traceagent-client-ui-conversation/client'

/** What a pill states about the workspace of the latest turn. */
export type WorkspaceMode =
  | { readonly kind: 'isolated' }
  | {
    readonly kind: 'in-place'
    readonly reason: 'workspace-too-large' | 'isolation-disabled'
    /** Journal coverage of the turn; absent when the log carries no `undo` field. */
    readonly undo?: WorkspaceUndoFacts
  }
  | { readonly kind: 'limited'; readonly reason: string }

/** Undo coverage the change journal reported for one in-place turn. */
export interface WorkspaceUndoFacts {
  /** Whether every captured mutation can be restored, some were not captured, or none can. */
  readonly state: 'tracking' | 'partial' | 'unavailable'
  /** Reasons the journal reported for a partial or unavailable turn. */
  readonly reasons: readonly string[]
  /** Tools the turn ran that may change files outside the journal. */
  readonly untrackedTools: readonly string[]
  /** The turn recorded no file, so there is nothing to restore for it. */
  readonly empty?: boolean
}

/** Non-rewindable reasons that mean the workspace was deliberately not copied. */
const IN_PLACE_REASONS: ReadonlySet<string> = new Set(['workspace-too-large', 'isolation-disabled'])

/**
 * Read the journal facts of one turn.
 *
 * @param data - `turn/end` data when the turn finished, otherwise `turn/start` data.
 * @returns the facts, or `undefined` when the turn carries no `undo` field.
 */
function undoFactsOf(data: {
  undo?: { state: 'tracking' | 'partial' | 'unavailable'; reasons?: readonly string[]; untrackedTools?: readonly string[]; empty?: boolean }
} | undefined): WorkspaceUndoFacts | undefined {
  const undo = data?.undo
  if (undo === undefined) return undefined
  return {
    state: undo.state,
    reasons: undo.reasons ?? [],
    untrackedTools: undo.untrackedTools ?? [],
    ...undo.empty === true ? { empty: true } : {},
  }
}

/**
 * The undo coverage of one in-place mode.
 *
 * @param mode - an in-place mode.
 * @returns the state a pill or a row states; `unknown` when the log carries no journal facts.
 */
export function workspaceUndoState(
  mode: Extract<WorkspaceMode, { kind: 'in-place' }>,
): 'tracking' | 'partial' | 'unavailable' | 'unknown' {
  return mode.undo?.state ?? 'unknown'
}

/**
 * Read the workspace mode of one turn.
 *
 * @param turn - turn boundaries, as the conversation timeline publishes them.
 * @returns the mode, or `null` when the turn carries no workspace facts (no workspace, or an older log).
 */
export function workspaceModeOf(turn: Pick<TurnLocation, 'start' | 'end'>): WorkspaceMode | null {
  const start = turn.start
  if (start?.type !== 'turn/start') return null
  const data = (start as Partial<NonNullable<typeof start>>).data
  if (data === undefined || data.rewindable === undefined) return null
  const reasons = [...data.nonRewindableReasons ?? [], ...turn.end?.type === 'turn/end' ? turn.end.data.nonRewindableReasons ?? [] : []]
  const inPlace = reasons.find(reason => IN_PLACE_REASONS.has(reason))
  if (inPlace !== undefined) {
    // The end boundary carries the final state: a turn tracked at its start can
    // be partial by the time it seals.
    const undo = undoFactsOf(turn.end?.type === 'turn/end' ? turn.end.data : data)
    return {
      kind: 'in-place',
      reason: inPlace as 'workspace-too-large' | 'isolation-disabled',
      ...undo === undefined ? {} : { undo },
    }
  }
  if (reasons.includes('workspace-not-configured')) return null
  if (data.rewindable && reasons.length === 0) return { kind: 'isolated' }
  return { kind: 'limited', reason: reasons[0] ?? 'unknown' }
}

/**
 * The newest turn that states a workspace mode, with its one-based turn number.
 *
 * @param order - turn numbers in timeline order.
 * @param turns - turn boundaries by number.
 * @returns the turn number and its mode, or `null` when no turn states one.
 */
export function latestWorkspaceEntry(
  order: readonly number[],
  turns: ReadonlyMap<number, Pick<TurnLocation, 'start' | 'end'>>,
): { readonly turn: number; readonly mode: WorkspaceMode } | null {
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const turn = order[index] as number
    const entry = turns.get(turn)
    const mode = entry === undefined ? null : workspaceModeOf(entry)
    if (mode !== null) return { turn, mode }
  }
  return null
}

/**
 * The mode of the newest turn that states one.
 *
 * @param order - turn numbers in timeline order.
 * @param turns - turn boundaries by number.
 * @returns the latest turn's mode, or `null` when no turn states one.
 */
export function latestWorkspaceMode(
  order: readonly number[],
  turns: ReadonlyMap<number, Pick<TurnLocation, 'start' | 'end'>>,
): WorkspaceMode | null {
  return latestWorkspaceEntry(order, turns)?.mode ?? null
}
