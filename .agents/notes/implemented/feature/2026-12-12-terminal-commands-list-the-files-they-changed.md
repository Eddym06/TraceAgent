# Agent Note: Terminal commands list the files they changed, and re-running keeps the files

Status: implemented

## Problem

A terminal command in an in-place session could create, overwrite, or delete files and the chat showed nothing: the before/after comparison around `bash` and `pwsh` already knew which paths differed, but it only fed the undo journal. Overwrites were visible only as conflicts inside the undo dialog. The same dialog also broke re-running a turn: "Re-run this turn" opened it, every file the command wrote was a conflict of unknown origin, and the only way on was "Overwrite my edits".

## Decision

- The comparison names each changed path as `created`, `modified`, or `deleted`. Files past the byte or file limit are compared by filesystem version, so they are named although they cannot be restored. Overlapping calls and failed captures still name nothing.
- `session-checkpoint-policy` attaches the list to that call's result as presentation metadata (`changedFiles`) through a new optional `meta` on the accepting `tools/post-execute` decision. It is on the logged `tool/result` event, not in the content the model receives, so the model-visible rule is unaffected and no session event or format version changes. `changeJournal.externalSnapshot.maxListed` (default 50) bounds the list; the rest are counted.
- The tool row lists the files under the command (clicking opens one), and the folded process pill adds "changed N files".
- `session.fork` accepts `keepFiles` with `rewindTurn`: the conversation of an in-place turn is rewound without requiring the journal undo first. The re-run dialog offers it next to the undo.

## Alternatives considered

**Enable the external watcher by default.** It has no per-command attribution, only a phase, and stays off by owner decision.

**Append the list to the command's output for the model.** It would tell the model what it overwrote, but changes model-visible text and snapshots; deferred.

**A new session event per command.** A format change for data that already fits the result's metadata.

**Treat shell-origin files as safe to restore when their hash matches the post-command state.** It would remove the re-run conflict, but changes what undo may overwrite; not decided here.

## Consequences

Buys: every command's effect on files is visible without opening the undo dialog, including for repositories above the comparison limits; re-running works without discarding files. Costs: one extra `lstat` result kept per unread file in the two in-memory snapshots, and a re-run that keeps files runs on the changed files, so a command that appends repeats its append.

It does not cover: sessions with an isolated copy, persistent terminals, background jobs, the user's own terminal, writes by other processes during the call, or excluded directories such as `node_modules` and `.git`.

## Testing

`external-snapshot.spec.ts` (versions of unread files, unknown paths), `in-place-journal.integration.spec.ts` (real child process results carry the list, also past the limit), `activity-groups.client.spec.ts`, `changed-files.client.spec.tsx`, `chat-branch-tails.client.spec.tsx` (re-run keeping files), `commands-undo.host.spec.ts` (`keepFiles`). Checked in the desktop app with a command that created, changed, and deleted a file.
