# Agent Note: The workspace pill reports a turn this tab undid

Status: implemented

## Problem

The pill under the composer states how the latest turn treated the workspace. For a turn that ran in place with full journal coverage it read "In place · undoable", and it kept reading that after the user undid the turn. The only record of the undo available to the client is the in-tab store the turn footer already reads, and `StatsPills` never looked at it because it had no session id.

## Decision

`StatsPills` takes the owning session id from the session slot props, re-renders on the in-tab undo revision, and passes a boolean to `WorkspacePill`, which then reads `stats.workspace.undone` (`In place · undone`).

- **The turn number comes from the same walk that picks the mode.** `latestWorkspaceEntry` returns `{ turn, mode }`; `latestWorkspaceMode` delegates to it, so the pill and the undo range cannot disagree about which turn they describe.
- **Only the undo store decides.** The durable journal remains the record; the pill states what this tab just did, exactly like the footer label, and returns to the journal-derived reading after a reload.
- **The mode attributes stay.** `data-workspace-mode` and `data-undo-state` keep describing the turn, so styling and tests keyed on them are unaffected.

## Alternatives considered

**Ask the host for the undo status on every render.** Rejected: it turns a local fact the tab already recorded into a network round trip, and the answer would still have to be invalidated by the same revision.

**Change the durable journal projection instead.** Deferred: an undo is not a property of the turn's start or end boundary, and adding a client-visible field to the projection would duplicate the store the footer already uses.

## Consequences

`stats.workspace.undone` and `stats.workspace.undoneHint` are new keys in the chat namespace, in both English and Spanish. Three specs that render `StatsPills` now pass a session id, and two tests cover the new reading: `latestWorkspaceEntry` names the turn, and `WorkspacePill` renders `In place · undone` with its hint.

The web goldens that contain the pill text could not be refreshed on this host (the web lane cannot boot its scaffold), so a POSIX refresh may be needed if a recorded page includes the undone reading.
