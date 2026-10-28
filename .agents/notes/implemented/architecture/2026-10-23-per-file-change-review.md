# Agent Note: per-file change review in the undo dialog

Status: implemented

## Problem

The undo dialog plans a whole turn. It lists every path the turn changed, but the only actions apply the complete plan: restore every restorable file, or retry the conflicts a partial undo skipped. A person who wants to keep one generated file and revert the other five has no way to say so. Reverting the five by hand outside the app makes the journal see six modified paths, so a later undo skips all of them instead of restoring only the file that was kept.

The journal already stores the prior bytes and the after-state hash for each path. The missing piece is a path-scoped apply that uses that data without consuming the whole turn.

## Decision

The existing undo dialog is the per-file review. After its dry run, every restorable path has an `Undo` checkbox, checked by default. The primary action applies only the checked paths.

- **The wire request has a path filter.** `UndoTurnsRequest` and `SessionUndoTurnsRequest` carry `paths?: readonly string[]`. A dry run with `paths` reports only those paths. An apply restores only those paths under the same lock, recovery plan, version guard, and rollback as a whole-turn undo. The host intersects the request with the plan and ignores paths the plan does not contain; the client sends only paths it received from the plan. An empty selection never consumes the turn.
- **A path-scoped apply consumes the turn only when the selection covers the rest.** The planner still classifies every path in the suffix. Kept paths stay in the turn's undo history, so the turn tail still offers `Undo changes` and a later review restores them. When the selected paths cover every path that still needs a write, the apply marks the turns undone exactly as a whole-turn undo does.
- **Already-restored paths are skipped, not conflicts.** A later review sees a path whose current bytes already equal the target prior bytes. The planner reports it in `skipped`, not in `conflicts`. A second selection that restores the remaining paths can still consume the turn.
- **A conflict outside the selection does not block the selected restore.** The planner collects every conflict for the consume decision but reports only conflicts in the requested paths. Selecting all restorable paths keeps the existing `Undo what is possible` action; a subset uses `Undo N selected file(s)`.
- **Recovery records the scope.** `UndoRecoveryRecord` gains an optional `consume` flag. A path-scoped apply writes `consume: false`; resuming it after a crash finishes the selected restores without marking the turn undone. Records without the flag keep consuming the turn, and the parser rejects a non-boolean value.
- **The dialog reports both decisions.** After a subset apply it says how many files were restored and that kept files can still be undone, and it does not record the turn as fully undone in the client's undo state. Applying every restorable path records the turn as undone as before. The force action still restores the whole plan, including kept files, and its confirmation says so.
- **The dialog remains the only review surface.** It already owns the per-turn plan, conflict reasons, force confirmation, focus trap, and copy. The diff viewer is a separate surface.

Selecting no paths disables the primary action. A retry plan already scopes the apply to the skipped paths, so it has no per-file checkboxes.

## Alternatives considered

- **Revert selected files through the workspace-files API.** Rejected: the prior bytes live in the journal, not in a client-readable service. Exposing them and then writing through a second API duplicates the journal's version guard, rollback, and path policy, and a crash between the read and the write leaves no recovery record.
- **Mark the turn undone for any subset and record the kept paths.** Rejected: the turn tail and workspace pill would say the turn is undone while kept files remain changed, and the kept files would lose their undo path. A separate `kept` marker and a third pill state add durable vocabulary for a result the journal can represent by leaving the turn open.
- **Review in a new sidebar panel.** Rejected: the panel would need its own turn selection, dry run, conflict explanations, force confirmation, and focus handling, duplicating the dialog while separating a change from its turn.
- **Use `git checkout` or the Git panel for per-file rejection.** Rejected: it only reaches tracked, committed content, not the pre-turn bytes of an untracked or partially staged file, and it bypasses the journal's version guard.
- **Apply each rejected file as its own whole-turn undo.** Rejected: the first call consumes the turn, so the second rejects every later attempt as already undone.

## Consequences

- A subset restore leaves the undo marker absent. The client skips its `onUndone` callback and leaves the transcript's undo action in place; a later full review takes the ordinary path.
- A crash during a path-scoped apply resumes through the recovery record with `consume: false`, so recovery cannot mark the kept paths undone.
- An older host ignores `paths` and restores every file. The web client and its host ship as one artifact, so supported deployments do not mix versions; a remote or stale host would need an explicit capability check before exposing the selection.
- `Keep` means "leave this change for now", not "remove it from undo history". The dialog copy says kept files can still be undone.
- The workspace or journal can change between the dry run and the apply. The host re-plans and reports conflicts or skips; it never trusts client-remembered hashes.
- Verification: `packages/session/workspace-change-journal/tests/storage-edges.spec.ts` covers the recovery flag, `packages/session/session-checkpoint-policy/tests/undo.spec.ts` covers path filtering, already-restored skips, empty selections, unselected conflicts, and recovery, `packages/api/session-controller/tests/commands-undo.host.spec.ts` covers request forwarding, and `packages/client/ui-chat/tests/undo-dialog.client.spec.tsx` covers the selection and copy. The touched source files stay at the per-file coverage gate.
