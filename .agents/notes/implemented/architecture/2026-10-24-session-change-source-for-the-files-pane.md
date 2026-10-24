# Agent Note: The Files pane reads changes from the Session journal

Status: implemented

## Problem

`packages/client/ui-sidebar-files` renders a changed-file list from `WorkspaceGit.status`/`WorkspaceGit.diff`, which shell out to `git`. A workspace that is not a repository answers `available: false`, and the pane then has nothing to show even when the Session just created, edited, or deleted files in it. The product already records those changes: `workspace-change-journal` keeps every in-place turn, and `session-checkpoint-policy` writes it for undo. Nothing exposed those bytes as a change list.

## Decision

`WorkspaceGit` gains two read-only methods beside `status`/`diff` in the same namespace, so a client swaps the source without learning a second wire shape:

- `sessionStatus(scope)` aggregates the Session's journaled turns. Per path it keeps the **first** turn that touched it — those bytes are the state before the Session's first change — reads the file as it is now, and reports `added` (no prior bytes), `deleted` (file gone), `modified`, or `renamed` when one removed path and one added path share bytes uniquely on both sides. A path whose bytes came back identical is dropped, and each remaining entry carries `linesAdded`/`linesRemoved` from `countChangedLines`.
- `sessionDiff(scope, path)` renders a unified patch between the journaled bytes and the current file, with the same `WorkspaceGitDiff` fields. A binary side answers `kind: 'binary'` with no patch; a patch past `maxDiffBytes` is cut and flagged `truncated`.
- Both are pure reads: they never write a checkpoint, a manifest, or a journal record, so opening the pane cannot change what undo would do.

A path the source cannot compare leaves the report rather than guessing: a directory or symlink where the journal recorded a file, a file past `maxSessionReadBytes`, a missing blob, a turn recorded against another workspace root, an unsealed-before capture, or a path the host refuses to stat. This mirrors what the checkpoint diff already does with an incomplete record.

`maxSessionReadBytes` is a new `Config` field separate from `maxDiffBytes`, because a patch may be cut while the file itself is still readable; the read cap is enforced by `fs.readBytes`, whose `FS_TOO_LARGE` failure the source treats as uncomparable.

`unified-patch.ts` writes the patch in-process. It trims the common prefix and suffix, runs an LCS over the trimmed middles under a line cap and a cell cap, groups changes into hunks with three lines of context, and prints `-0,0` / `+0,0` for an empty side the way `git diff` does.

The journal reaches this package as the `workspaceChangeJournal` service, provided by `session-checkpoint-policy` next to `workspaceUndo`, declared by this consumer (a shared augmentation on the provider caused the `vendor/cordis` project-reference failure `TS6305`). Its absence means the deployment journals nothing and the Session source answers `available: false`.

An isolated Session writes no journal at all: `session-checkpoint-policy` records in-place turns only, so the default isolation mode left the pane empty even after a turn changed files. Both methods therefore resolve the Session's copied workspace first, through `resolveBranchWorkspaceRoot` — the same call `tool-fs`, `tool-bash`, `tool-pwsh`, `tool-ast-grep`, `tool-multi-file-edit`, and `execution-safety` make — and compare that copy against the earliest baseline its turns captured in `workspaceCheckpointStore`. The oldest captured entry per path is the state before the Session's first change, the copy holds the state now, and the copy also names the paths the Session created, which a baseline alone cannot. A Session without a live copy — never isolated, or already applied or discarded — falls back to the journal, and one with neither answers `available: false`; a registry that refuses the Session, or a copy with no captured baseline, is that same fallback rather than an error. The walk of a copy skips version-control metadata and `node_modules`, the two directories the copy and its baselines never hold, and needs no cap of its own because the isolation policy only copies a workspace inside its file and byte limits.

## Alternatives considered

**A sibling namespace (`workspaceSessionChanges`).** The client needs one switch between two implementations of the same three operations; two namespaces would double the wire surface, the descriptor list, and every future consumer for no difference in behavior.

**Shell out to `git diff --no-index` with temporary files.** It needs two writes, a temp path that leaks into the patch headers, and an exit code that means "differences found" rather than failure — on a Host that may not be able to write beside the workspace. The in-process writer has no process, no temp state, and is covered by its own spec.

**Read the change list from `git status` alone when a repo exists.** The pane still needs the Session's own baseline (what the files looked like before the turn), which `git status` reports against HEAD, not against the Session.

## Consequences

`packages/api/workspace-git/tests/workspace-session.spec.ts` drives the two methods through a mounted `fs-local`, `subprocess-local`, and an authored journal: created/modified/deleted with measured counts, identical bytes dropped, an unambiguous rename, both binary sides, a lost blob, an unsealed prior capture, a foreign root, an entry cap, a byte-cap cut, a writer refusal, a directory at a journaled path, an oversize file, and a path the host cannot stat. `tests/unified-patch.spec.ts` covers the writer's own edges (identical sides, `/dev/null` on either side, a last line without a newline, one hunk versus two, the line cap, the cell cap). The new source and the writer hold 100% statement, branch, function, and line coverage; the package's remaining uncovered locations (`index.ts` 264–266, 300, 323–345, and the checkout helpers past 757) predate this change and belong to the `git` paths.

`maxSessionReadBytes`, `sessionStatus`, and `sessionDiff` are additive: `status`/`diff`, their descriptors, and their expected outputs are unchanged. The client switch to these methods lands separately.

## Manual verification

In a folder that is not a git repository: start the Web profile, ask the agent to create `a.txt`, edit `b.txt`, and delete `c.txt`, then open the Files pane. The Host answers `sessionStatus` with `A`/`M`/`D` for the three paths and `sessionDiff` with the numbered patch for each.
