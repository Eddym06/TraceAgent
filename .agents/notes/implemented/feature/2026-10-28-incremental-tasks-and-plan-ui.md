# Agent Note: Incremental task list, plan UI, and working on the real folder

Status: implemented

## Problem

1. `todo_write` made the model resend the whole list to change one status. That wastes tokens, invites the model to drop or reword tasks, and gives the UI no stable identity per task.
2. The plan was shown only as a collapsed strip above the composer, apart from the goal, with a spinner glyph and no sense of how long the work took.
3. Sessions ran in an isolated copy of the workspace by default. The agent's file tools wrote to the copy while its shell still showed the real path, and nothing in the UI merged the copy back.
4. Selecting the initial workspace retried on every session-list change. When attaching the new session to the workspace failed, the failed attempt's session joined the list, which triggered another attempt, without end.

## Decision

**Task list.** `todo_write` keeps its name. `todos` creates the list (ids `t1`, `t2`, … are assigned by the tool); `update`, `add` and `remove` change it by id; `todos` cannot be combined with the others. The tool reads the current list from the `todos` projection and appends a `todo/write` snapshot of the whole resulting list, so the session log, replay and the client projection keep their shape. `TodoItem.id` is optional because snapshots written earlier have none. The result text lists every task with its id so the model never has to guess one. The list still ends at the next `turn/start`; a change in a later turn is rejected with an error that says to create a list.

**Plan UI.** `TaskChecklist` and `TaskProgress` in `ui-primitives` draw the rows (a filled check, an animated active ring, a dashed pending ring) and a progress bar. The chat shows a task island under the activity pill with a timer from the Turn's start to its end; it recedes while the process rows are open. The goal strip is one card: the goal first, and behind a chevron the task list, so the strip above the composer carries both. While a goal is showing, the standalone plan strip steps aside. The goal sits above the edited-files strip. File and link colour is a new `--ta-link` token (violet) instead of the teal accent.

**Real folder.** `session-checkpoint-policy` defaults `isolation.mode` to `never`: sessions work on the real folder and undo uses the change journal. Standby copies are not prepared when isolation is off. `auto` and `always` remain.

**Initial workspace.** The client stops retrying the initial selection after three failures.

## Known gaps

- When attaching a session to a workspace fails, the server keeps the session it created; there is no session-discard API to roll it back.
- While a command runs in the foreground, nothing moves it to the background after a wait; that is designed but not built.
- The keyless snapshot sidecars (`tool-schemas.expected.json`) still hold the old `todo_write` schema; they are regenerated on POSIX with a key.
- The plan strip and the island can both show the plan while no goal is set.
- Verified in a real browser session against the live API with one workspace; the native folder dialog was not exercised.

## Consequences

The model changes one task at a time by id instead of resending the list, and the UI keys each row by that id. Sessions work on the user's real folder by default, so the shell and the file tools see one path and undo runs through the change journal. The plan lives in the goal card, and the client stops retrying a failed initial workspace attachment after three attempts.

## Alternatives considered

**A separate tool for partial updates.** Rejected: two tools for one list would let the model call either, and the UI row, catalog and prompt would carry both.

**Ids chosen by the model.** Rejected: the tool numbers tasks so ids are short, unique and cannot collide with task text.

**Keeping isolation `auto` and fixing the merge back.** Rejected: the copy cost a scan and a copy per workspace, the agent saw two paths, and no UI merged the result.
