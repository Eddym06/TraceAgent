/**
 * Turns whose changes the user chose to keep from the changes dock above the
 * composer. A kept turn is acknowledged, not undone: the journal still holds it,
 * and the turn footer's Undo still reaches it. This only lets the dock stop
 * offering the same files once the user has said they are fine, and bring the
 * dock back when a later turn changes more.
 *
 * Browser-tab state, like the undone marker: the journal is the durable record.
 */
import { useSyncExternalStore } from 'react'

const keptThrough = new Map<string, number>()
const listeners = new Set<() => void>()
let version = 0

/**
 * Record that every turn up to and including `turn` is kept.
 * @param sessionId - session whose changes were kept.
 * @param turn - highest one-based turn the dock covered.
 */
export function markKept(sessionId: string, turn: number): void {
  keptThrough.set(sessionId, Math.max(turn, keptThrough.get(sessionId) ?? 0))
  version += 1
  for (const listener of listeners) listener()
}

/**
 * The highest turn kept in this tab.
 * @param sessionId - session that owns the turns.
 * @returns the turn number, or 0 when nothing was kept.
 */
export function keptThroughTurn(sessionId: string): number {
  return keptThrough.get(sessionId) ?? 0
}

/** Re-render the caller whenever a turn is kept; returns the current revision. */
export function useKeptRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    () => version,
    () => version,
  )
}

/** Forget every kept turn; tests use it to start from a clean store. */
export function resetKept(): void {
  keptThrough.clear()
  version += 1
  for (const listener of listeners) listener()
}
