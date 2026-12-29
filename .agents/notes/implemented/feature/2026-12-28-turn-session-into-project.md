# Agent Note: Turn a quick-start conversation into a project

Status: implemented

## Problem

[Quick start](2026-12-28-quick-start-workspace.md) Sessions share one folder. When a quick idea grows, the user had to create a folder, find which files belonged to the idea, move them, and start a conversation that knew nothing of the first.

## Decision

- **A new Session, not a moved one.** A Session's directory never changes, and a Workspace holds only Sessions whose directory is its own path. The [Session Controller](../../../../packages/api/session-controller/README.md) seeds a child with every completed turn, as a fork does, and gives it the new directory.
- **Files come from the change journal.** The conversation and its subagents are read together. A file they created and no other Session touched moves. A file that existed before, or that another Session also changed, is copied and stays.
- **Originals go last.** The folder is created, files are copied, the Workspace is registered, and the child Session is created. A failure up to there removes only what the call created. Originals are removed at the end, one by one, and only if unchanged since their copy.
- **Never into an existing folder.** Creation fails when the name is taken, so the rollback can delete the folder without looking at its content.
- **The model is told.** The child's system prompt names the new directory, and a queued context message explains that older absolute paths refer to the old one.
- **The Client archives the source** after opening the child. The other order would clear the selection for a moment. The Host call leaves the source alone, so other callers can keep it.
- **The user sees the plan first.** The dialog lists the files, says which ones stay too, and says when the journal knows of work it could not record.

## Alternatives considered

- **Moving the whole Quick start folder.** It holds the files of every other quick idea.
- **Changing the Session's directory in place.** The header is immutable, and the undo journal, checkpoints, and Workspace membership rely on it.
- **A preselected card in the conversation flow.** The dock above the composer stays visible at the end of a long conversation and needs no logged event.

## Consequences

Undo of the turns before the move is not available in the project: their journal belongs to the source Session. Dependencies and other files the journal does not record stay in Quick start. The queued message is lost if the app closes before the next prompt; the system prompt still names the new directory.
