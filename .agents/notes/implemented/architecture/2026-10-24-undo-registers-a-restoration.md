# Agent Note: An undo registers a restoration instead of consuming a checkpoint

Status: implemented

## Problem

An undo marks the journaled turn `undone` and nothing else. The turn's record keeps the bytes from before the turn, the workspace holds the restored state, and no artifact says which state the workspace is in now. Consequences:

- The timeline is not readable. `turn/start` still says the turn happened, `CheckpointTree` still offers "Restore" for it, and nothing in the session says the turn was undone; a reader has to reconstruct the state from the undo report, which lives only in the chat surface that ran it.
- The checkpoint a reader would rewind to and the state the workspace is in disagree, so restoring "to before turn N" after an undo silently repeats work the user already reversed.
- There is no redo: the after-state bytes exist only inside the transient recovery plan (`UndoRecoveryRecord.files[].currentHash`), whose record is deleted when the undo completes.

## Decision

The journal gains a **restoration timeline**: append-only records that say "this session restored its workspace to the state after turn N" (an undo) or "re-applied what turn N left" (a redo). A checkpoint itself is never rewritten; what changes is a turn's *marker* (metadata), never its captured bytes.

**Records.** `packages/session/workspace-change-journal/src/types.ts` adds `JournalRestorationRecord` (`{ version: 1, id, sessionId, at, root, ofTurn, kind: 'undo' | 'redo', mode: 'all' | 'partial', entries: [{ path, afterHash | null }] }`) and an optional `restorationId` on `JournalUndoneMarker` (line 133). Both are additive: a record written before this change parses to the same value it did, because every new field is optional and absent means "no restoration recorded".

**Storage.** `FileChangeJournal` (`journal.ts:411`) writes one file per restoration under `<session>/restorations/<id>.json` through the same temp-and-rename helper the turn records use (`writeRecord`, line 600). Ids are derived from the turn and the ordinal of its restorations (`undo:7:1`), so a retry after a crash reproduces the same id and `recordRestoration` is idempotent instead of appending a second record.

**Where the after-state bytes come from.** Nothing new is stored at seal time. The undo planner already stores each selected path's current bytes with `journal.storeBlob` before writing (`undo.ts`, the `currentHash` it keeps for rollback); the restoration record names those hashes, so a redo re-applies them without a second copy of every changed file.

**Atomic ordering** (`packages/session/session-checkpoint-policy/src/undo.ts`). A restoration is written only after every planned write succeeded, immediately before the turns are marked undone (`run`, line 877; the crash-recovery path `resume`, line 558):

1. every path written, or a rollback already threw `UndoApplyError` with `rollbackFailed` (nothing recorded);
2. `recordRestoration({ kind: 'undo', ofTurn, mode, entries })` — entries name the after-state hash of every selected path, `null` when the path was absent after the turn;
3. `markUndone(..., { restorationId })` for each selected turn.

A crash between 2 and 3 leaves a restoration whose turn is not yet marked; `resume()` finishes the same plan and writes the same id, so the timeline never gains a duplicate and never loses the link. A `dryRun` returns before step 1 writes anything. A path-scoped undo records the subset it restored.

**Redo.** `WorkspaceUndoTarget` gains `redoTurn(sessionId)`, which re-applies the newest restoration of kind `undo` whose turn is still marked: each entry with a hash is written under the same version guard the undo uses, each `null` entry is removed, and the turn's marker is cleared with `journal.markRedone`. A redo writes `kind: 'redo'` with the same entries, so the timeline reads turn → undo → redo and the turn becomes undoable again.

**Presentation.** `session-controller` exposes `undoTimeline(sessionId)` (turns with their markers plus restorations) and `redoTurns(sessionId)` on the same namespace as `undoTurns`. `TurnUndoState` (packages/core/session/src/types.ts) gains the optional `restorationId`, so the pill and any consumer that already reads `turn.end.undo` can name the state; `CheckpointTree` merges the timeline and paints each row as current, undone-with-restoration, or restoration, and never offers "Restore" for a turn an undo consumed.

## Alternatives considered

**Mutate the checkpoint record.** Rewriting the pre-turn manifest would make "the state before turn N" unreadable after an undo, and a checkpoint that changes under a reader breaks the one guarantee the rewind path relies on.

**Store after-state bytes at seal.** That doubles journal bytes per changed file for every turn, including the majority nobody ever redoes. Reading them from the blobs the undo planner already stored costs nothing and needs no new capture path.

**Emit a session event per restoration.** A new event type is a session-format change that every older build refuses to read unless it is ignorable, for data that is already durable in the journal. The optional `restorationId` on `TurnUndoState` keeps existing logs readable, and the timeline is read on demand through a Remote call.

**A second checkpoint per undo.** The brief's constraint holds: a normal turn still records one checkpoint, and an undo records a restoration *record*, not a manifest.

## Consequences

- `packages/session/workspace-change-journal`: `recordRestoration`, `restorations`, `markRedone` on the journal face, plus parse/validate/idempotency tests and a compatibility test that reads a turn record written without `restorationId` and produces the same result as before.
- `packages/session/session-checkpoint-policy`: `undo.ts` records restorations inside the atomic sequence, gains `redoTurn`, and reports the restoration id in `UndoTurnsReport`; the invariants (all-or-nothing, `UndoApplyError` with `rollbackFailed` keeping `undo.json`, writes under `runWithSuppressedFsMutations` with version guards, per-session lock, `force` never overriding `symlink`/`not-a-file`/`too-large`/`unreadable`/`prior-unavailable`) are unchanged.
- `packages/api/session-controller`: `redoTurns`, `undoTimeline`, and the shared `inPlaceUndo` guard the three commands now use, so a deployment without the journal reports the same `session/undo-unavailable` for all of them.
- `packages/api/session-controller`, `packages/client/ui-trajectory`, `packages/client/ui-chat`: the timeline read, the redo command, and the three row states with English and Spanish text.
- Session format: no structural change. `SESSION_FORMAT_VERSION` stays as it is; only an optional field is added to an existing event, and a recorded session replays identically.

### Map of the paths this touches

| Path | Role |
| --- | --- |
| `packages/session/workspace-change-journal/src/types.ts:133` | `JournalUndoneMarker`; the optional `restorationId` joins it here. |
| `packages/session/workspace-change-journal/src/journal.ts:531` | `markUndone` rewrites one turn record's marker. |
| `packages/session/workspace-change-journal/src/journal.ts:600` | `writeRecord`, the atomic temp-and-rename writer a restoration reuses. |
| `packages/session/session-checkpoint-policy/src/index.ts:581` | `agent/workspace-checkpoint`: opens the journal turn for an in-place checkpoint. |
| `packages/session/session-checkpoint-policy/src/undo.ts:657` | `run()`: plan, writes, rollback, then `markUndone` (line 877). |
| `packages/session/session-checkpoint-policy/src/undo.ts:521` | `resume()`: finishes a plan a dead process left; marks undone at line 558. |
| `packages/session/session-checkpoint-policy/src/undo.ts:474` | `markUndone` in the engine, the single place a marker reaches the journal. |
| `packages/session/workspace-checkpoint-store/src/types.ts` | `CheckpointManifest` and `list(branchId)`: the pre-turn captures a rewind uses; untouched by this change. |
| `packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts:269` | Builds `TrajectoryCheckpointState` from `turn/start` events. |
| `packages/client/ui-trajectory/src/client/CheckpointTree.tsx` | The checkpoint list and its "Restore" button. |
| `packages/client/ui-trajectory/src/client/TrajectoryTable.tsx` | The turn row that shows the undo state and the `ChangeCounts` of a turn. |
| `packages/core/session/src/types.ts` | `TurnUndoState` on `turn/start`/`turn/end`. |
