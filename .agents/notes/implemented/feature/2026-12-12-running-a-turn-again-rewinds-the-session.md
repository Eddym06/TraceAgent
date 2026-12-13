# Agent Note: Running a turn again rewinds the Session

Status: implemented

## Problem

"Re-run this turn" and "Edit and resend" forked a new Session. The owner wants the work redone from the earlier checkpoint in the same conversation. For terminal commands the path was also blocked: every file a command wrote counted as an undo conflict of unknown origin.

## Decision

- `session.prompt` accepts `rewindTurn` (and `keepFiles`). The Host requires an idle Agent, a turn that ran in place, no summary that stands for messages from before it, and, without `keepFiles`, a complete journal undo of that turn and the later ones.
- The Host names the first message of the rewound turn. The loop replaces the surface from that node on, by position, with one empty `system/message`, inside the step, after the request is admitted and together with the prompt that runs again. A rejected or failed prompt hides nothing, a replacement written later into an older position stays, and released-format validation accepts the log. Runtime context the cut hides is injected again.
- A steering prompt cannot rewind, and work queued while the prompt is admitted refuses it.
- The log keeps every event and the session format is unchanged: replacement is an existing surface operation. The Chat view hides the replaced turns from the transcript, totals and undo actions.
- An isolated turn still runs in a branch: its files live in a separate copy.
- The journal undo skips turns undone in full, so a later undo can cross a rewound range. Content a terminal command changed or deleted is restored without asking while the path is as the turn left it; removing a file a command created still needs the user, because it can be the only copy of an excluded file the command moved.

## Alternatives considered

**Keep forking.** Rejected by the owner.

**A truncate surface operation or a new event type.** Both change the session format; an ordinary replacement already hides history from the model.

**Restore every terminal change without asking.** A rename of an excluded file would then delete its only copy.

## Consequences

Projections that fold raw events (todo list, plan mode, token totals) still include the rewound turns. The trajectory view shows them. A user edit made to a file between a command and the end of its turn is indistinguishable from the command's own write and is restored over; so is a command that renamed an excluded file over a tracked one. Redo brings the overwritten content back. Injected notes that are sent once per Session, such as memory, are not sent again when the first turn is rewound.

## Testing

`rewind.spec.ts` (model history after a rewind), `commands-undo.host.spec.ts` (refusals), `undo-revision.spec.ts` (ranges across undone turns), `in-place-journal.integration.spec.ts`, `apply-inject.client.spec.tsx`.
