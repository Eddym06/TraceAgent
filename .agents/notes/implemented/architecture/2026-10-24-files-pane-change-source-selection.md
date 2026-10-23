# Agent Note: The Files pane picks its change source per workspace

Status: implemented

## Problem

The Files pane called `workspaceGit.status` and `workspaceGit.diff` directly: the tree, its store, and its body all named Git. The Host now also answers `sessionStatus`/`sessionDiff` for a workspace with no repository, so the pane needed one place that decides which of the two describes a workspace — and a third source should be addable without touching the tree.

The pane also had no way to learn that an undo rewrote files. The change feed it follows (`workspaceFiles.changes`) reports `fs/observed`, which tools emit; an undo restores files through the filesystem capability without emitting any observation, so after an undo the pane kept showing the pre-undo overlay and a listing that still contained a file the undo had removed.

## Decision

`change-source.ts` owns the seam: one `ChangeSource` with `status`, `diff`, and `subscribe`, and two implementations.

- `gitChangeSource` reduces `workspaceGit.status` to the overlay and reports no line counts.
- `sessionChangeSource` reduces `workspaceGit.sessionStatus` to the same overlay, keeping each path's measured `linesAdded`/`linesRemoved` beside its category.
- `combinedChangeSource` is what the pane installs: it reads Git first, falls back to the Session journal when Git answers `available: false`, and keeps that choice per session so a patch is always read from the source that produced the overlay the reader clicked. A failed Git read is returned as it is, so a carrier error never swaps sources behind the reader's back.

`filesFace(list, source)` takes the source instead of three callbacks, and the store's overlay gains `counts` beside `byPath`. The body renders `ChangeCounts` next to a file's badge, so a Session-sourced change shows `+N −M` and Git-sourced changes keep their badge alone. A path with no measured counts renders nothing extra.

The undo now reports each path it rewrote: `createWorkspaceUndo` takes an optional `observe(target, state, version)` callback, and `session-checkpoint-policy` turns it into `ctx.emit('fs/observed', …)`. That is the same channel a tool uses, so the pane's existing feed re-lists the directory, refreshes the overlay, and pulses the row — no new client subscription, and any other consumer of the feed learns about an undo too.

## Alternatives considered

**Keep `status`/`diff` and branch inside the face.** The face would grow a mode flag per call and the store a source tag; the tree would still know that two sources exist. The interface keeps that decision in one function.

**Have the client watch session events to refresh after an undo.** A session-event stream carries far more than this pane needs, and it would make a filesystem view depend on the session log's vocabulary. The missing observation was the smaller, more accurate gap: an undo *is* a workspace mutation.

**Emit `fs/observed` from `undo.ts` directly.** `undo.ts` deliberately holds no Cordis context (it takes `files`, `journal`, `warn`), so the callback keeps that shape and the policy owns the event.

## Consequences

The pane's rendered behaviour was verified against the built app on port 3199 with a real turn in a folder that is not a repository: the tree drew `+1 −0` with badge `A` for the created file and `+3 −1` with badge `M` for the edited one, and the badge opened a numbered patch whose lines read `-two (edited)` / `+TWO` between two context lines — all from the Session journal, since the folder has no `.git`.

Two limits were observed and are not fixed here:

- **A deleted path has no row.** Both sources report it (`sessionStatus` answers `deleted`), but a filesystem tree can only draw paths that exist, so the `D` category has nowhere to appear. Showing deleted rows needs a tree that can list paths the listing does not contain.
- **A restore can be read mid-write.** Reloading the pane while an undo was still writing reported the undone file as `deleted` for one read; the next read reported it correctly. Reads taken during a restore are not ordered against it.

`pnpm run test` covers the new source seam (`tests/change-source.client.spec.ts`), the counts in the store and the row (`files-body.client.spec.tsx`, `store.client.spec.ts`), and the undo's observations (`undo-coverage.spec.ts`). `gen-cordis-catalog.ts` names `WorkspaceSessionStatus` and `ctx.workspaceChangeJournal` as exempt with this note as their owner; `docs/subsystems/workspace.md`, its translation, and `docs/config-catalog.md` were regenerated.
