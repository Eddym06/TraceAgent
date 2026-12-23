# Agent Note: undoing a turn that ran a command opens its undo plan

Status: implemented

## Problem

The bar above the composer refused to undo any file of a turn that also changed files through a terminal command. It said "Some changes in this turn were not recorded. Use Undo on the turn to review them first." The turn has no such action: the undo dialog only opened when a message was edited or sent again. An agent that edits a file and then runs a command is the common case, so most turns could not be undone from the app.

## Decision

`revertThroughJournal` still refuses to restore files behind an incomplete plan, and now reports `plan: true`. The bar then opens the same undo dialog the resend flow uses, for that turn alone. The dialog shows the coverage warning, the files the command changed, the conflicts, and the choices per file. Each file it restores is marked undone in the bar.

Provider errors gained two clearer messages in the same review of the app: a full context window is explained in the reader's language, and an invalid API key says where to change it.

## Alternatives considered

**Restore the recorded files at once and skip the plan.** Rejected: the plan also offers files that only the command changed, and hiding it would report a complete undo that is not one.

**Add an undo action to the footer of every turn.** Rejected: the footer lost that action on purpose, and the bar is where the reader already asks for it.

## Consequences

The first dialog of the bar closes and the plan takes its place, so an undo after a command takes one step more than one without. In the desktop app, a turn that edited one file, deleted another and created a third restored the first two and left the third marked as a conflict.
