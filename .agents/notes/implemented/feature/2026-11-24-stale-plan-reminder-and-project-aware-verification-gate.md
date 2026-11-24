# Agent Note: A stale-plan reminder, and a verification gate that knows whether the project can be checked

Status: implemented

## Problem

1. In a real run the agent wrote its task list once and left it at "1 in progress, 4 pending" through more than 130 tool calls, updating it only at the end. The persona already said to keep it current, and the model ignored that. Nothing in the harness noticed a stale list.
2. `verify-before-finish` reminded after any file change with no recognised check. In a folder with two loose scripts and no manifest there is nothing to run, so the reminder only cost an extra model step and moved the next-actions card into the middle of the answer. It also did not recognise syntax-only checks (`node --check`, `python -m py_compile`).

## Decision

- `tool-todo` counts the calls an agent makes after its last `todo_write` while a task is unfinished. At `staleAfterCalls` (default 8) it adds one notice to that call's result; after `maxStaleReminders` (default 2) ignored reminders it stops until the next `todo_write` or user message. A text-only prompt change was tried first and failed, and marking tasks automatically cannot work because the harness cannot tell which task finished.
- Both numbers are configuration fields and a user-owned settings namespace, `todo-reminder`, registered through `installSection` like `agent-loop`. Settings has a **Plan reminder** card in the Plugins section. Zero turns the reminder off.
- `verify-before-finish` reads the workspace root through the optional `fs` service and reminds only when a marker file exists (`onlyWithProjectChecks`, `checkMarkers`). A `package.json` counts only when its scripts define a check other than the `npm init` placeholder. When it cannot look (no `fs`, no session folder, an unreadable folder or manifest) it reminds as before. `node --check`, `python -m py_compile` and `python -m compileall` count as verifications; running a script does not.

## Alternatives considered

**A text-only prompt change.** Tried first; the model ignored it, so the harness counts calls and adds a notice to the tool result.

**Marking tasks automatically.** Cannot work, because the harness cannot tell which task finished.

No other alternatives were recorded when this was decided.

## Consequences

- `tool-todo` now has runtime and type dependencies on `llm` and `settings`, added to its manifest and tsconfig references; `verify-before-finish` gains `fs`. The lockfile needs the matching workspace entries.
- A reminder costs about 60 tokens and no extra model step, because it rides on a tool result. Models that ignore it are left alone after the cap; nothing forces compliance.
- A project with a manifest but no real check script now ends quietly, even if the model changed code; its own answer is the only statement of what ran.
- The list is cleared when a turn starts, so the reminder only watches lists the model wrote in the current turn.
