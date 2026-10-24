/**
 * Turns this browser tab restored, until a redo re-applies them.
 *
 * The durable record is the Host's change journal: its restoration timeline
 * says which turns an undo consumed and which a redo re-applied. This in-tab
 * marker exists so a turn footer, a stats pill, and a checkpoint row answer
 * without a second Host read, and so every reader re-renders the moment an undo
 * or a redo lands. It lives beside the Conversation shell because the chat, the
 * Trajectory view, and their dialogs all read it.
 */
import { useSyncExternalStore } from 'react'

/** Inclusive range of one-based turns one undo restored. */
export interface UndoneRange {
  readonly from: number
  readonly through: number
}

/** Ranges per session, oldest first: the order the journal's restorations keep. */
const ranges = new Map<string, UndoneRange[]>()
const listeners = new Set<() => void>()
let version = 0

/**
 * Record that a session's turns were undone.
 * @param sessionId - session whose workspace was restored.
 * @param range - inclusive turn range the undo covered.
 */
export function markUndone(sessionId: string, range: UndoneRange): void {
  ranges.set(sessionId, [...ranges.get(sessionId) ?? [], range])
  version += 1
  for (const listener of listeners) listener()
}

/**
 * Record that the newest undo was re-applied, so its turns are undone no more.
 *
 * A redo only ever reverses the newest undo — the journal re-applies the newest
 * undone suffix — so this drops the last range for the session and nothing else.
 * @param sessionId - session whose workspace moved forward again.
 * @returns whether a range was dropped, i.e. whether this tab showed anything undone.
 */
export function markRedone(sessionId: string): boolean {
  const recorded = ranges.get(sessionId)
  if (recorded === undefined || recorded.length === 0) return false
  ranges.set(sessionId, recorded.slice(0, -1))
  version += 1
  for (const listener of listeners) listener()
  return true
}

/**
 * Whether a turn is undone in this tab.
 * @param sessionId - session that owns the turn.
 * @param turn - one-based turn number.
 * @returns true when a recorded range covers the turn.
 */
export function isUndone(sessionId: string, turn: number): boolean {
  return (ranges.get(sessionId) ?? []).some(range => turn >= range.from && turn <= range.through)
}

/** Re-render the caller whenever a range is recorded or dropped; returns the current revision. */
export function useUndoneRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    () => version,
    () => version,
  )
}

/** Forget every recorded range; tests use it to start from a clean store. */
export function resetUndone(): void {
  ranges.clear()
  version += 1
  for (const listener of listeners) listener()
}
