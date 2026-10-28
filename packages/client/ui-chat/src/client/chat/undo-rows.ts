/**
 * The turns of a session that reported journal coverage, as the undo dialog and
 * the changes dock name them. One reader serves the turn footer and the dock so
 * the two never disagree about which turns can be undone.
 */
import type { ChatSnapshot } from '../contract/snapshot.ts'
import type { UndoTurnRow } from './undo-dialog.tsx'
import { workspaceModeOf } from './workspace-mode.ts'

/**
 * Every in-place turn that reported journal coverage, oldest first.
 * @param snapshot - the Chat target's current snapshot.
 * @returns one row per such turn.
 */
export function undoRowsOf(snapshot: Pick<ChatSnapshot, 'timeline'>): readonly UndoTurnRow[] {
  const rows: UndoTurnRow[] = []
  for (const number of snapshot.timeline.turnOrder) {
    const location = snapshot.timeline.turns.get(number)
    if (location === undefined) continue
    const mode = workspaceModeOf(location)
    if (mode?.kind !== 'in-place' || mode.undo === undefined) continue
    rows.push({ turn: number, ...mode.undo })
  }
  return rows
}
