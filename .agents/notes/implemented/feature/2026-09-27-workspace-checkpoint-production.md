# Agent Note: Workspace checkpoint durability (Phase 6)

Status: implemented

## Problem

Checkpoint data existed but could not be inspected or tuned: the Session had no way to report how much storage a workspace's checkpoints hold, nothing recorded how long captures, restores and garbage collection took, and conflict assistance had no place to keep a preview.

## Decision

The checkpoint store reports physical blob count, manifest count, and their combined bytes through `usage()`. The Session Remote exposes this as `session/checkpointUsage`; General Settings renders the read-only result. Deleting a branch view releases its retained manifests and invokes GC.

The checkpoint policy writes local JSONL timings for capture, restore, and GC to `~/.ta/logs/checkpoint-perf.jsonl` by default. The log has operation, timestamp, duration, and success fields; it does not contain workspace contents or leave the host. Logging failures cannot change checkpoint results.

The merge package accepts an injected proposal callback receiving base, destination, incoming, path, reason, and context for each text conflict. It returns suggestions without changing the workspace. Applying those suggestions requires explicit `approvedConflicts` for every conflict; the destination and plan are revalidated before a journaled restore. The Session Remote binds this to a one-shot, tool-free model request. The child session header opens a merge review dialog: it previews automatic edits and conflicts, can request a model proposal, lets the user edit each proposed file, and requires a separate approval checkbox for every conflict before applying to the parent view. Binary and non-file conflicts cannot receive a text proposal; they need manual resolution. A merge preview is retained in the checkpoint store until branch deletion if the user closes the dialog without applying; the current phase has no separate preview expiry mechanism. The merge action is visible on child sessions with a parent even if that child was not created by rewind; preview then explains that no rewindable branch exists.

## Verification

Windows Node 24 verification:

- Checkpoint store: 65 tests, 100% on store, usage, and performance sources.
- Branch view registry: 10 tests, 100% coverage.
- Merge: 20 tests, 100% source coverage.
- Session controller: 754 passed, 2 skipped, 100% on `index.ts`, merge host, and proposal sources.
- Chat UI: 358 tests, 100% on apply, storage row, and merge action.
- Policy: 17 tests, 100% on `index.ts`.
- An actual killed child process during capture left no manifest; reopening and GC removed its orphan blob while preserving a completed manifest.
- An actual killed child process during restore left an applying journal; reopening and GC rolled the destination back.
- Simulated `ENOSPC` after blob persistence published no manifest and made the turn non-rewindable before model dispatch.
- A 500-file Unicode workspace retained all path spellings. The case-spelling test checks the physical filesystem's behavior.

The `checkpoint-cross-platform.yml` workflow builds host and client packages and runs checkpoint store, branch view, merge, turn policy, Session Controller, chat UI, and the scoped-event invariant on Windows, macOS, and Linux with Node 24. Its results must be observed in GitHub CI; only the Windows run has executed locally. The workflow YAML parses locally and its three-platform matrix is present. The exact local test selection passed 1,227 tests across 89 files, with two Windows-only skips. The global host/client TypeScript projects and `tsdown` bundles passed. A separate regression selection covering the build fixes passed 98 tests across six files; targeted lint passed. WSL enumeration is denied on this machine, so it cannot stand in for Linux CI.

The final audit found a missing generated scope resolver for the new `agent/workspace-checkpoint` event. Its JSDoc now declares the subject and `gen-scoped-events` regenerated the resolver; the scope invariant test passes. It also corrected stale TraceAgent package references and typed test fixtures that prevented a clean global TypeScript build.

The final rewind audit fails closed when a branch contains the excluded `node_modules` tree or an escaping symlink. A branch that already has excluded dependencies starts as non-rewindable; a turn that creates them or an external symlink is invalidated before `turn/end`; the API rechecks for dependencies before forking in case the process stopped before recording the turn-end event. New branch views reject escaping source symlinks and rebase absolute links that stay inside the workspace. The chat disables edit/resubmit for an invalidated turn and explains the reason. VCS metadata is skipped during the audit; symlinks are never traversed.

Latest local Windows Node 24 verification after that audit: global host/client TypeScript build passed; the cross-platform workflow's exact local test selection passed 1,658 tests across 112 files with three skips; scoped-event generation check passed; targeted Oxlint passed; and `git diff --check` passed. macOS and Linux workflow results still require a GitHub Actions run.

The later path-policy audit added exact coverage for the changed checkpoint code: `capture.ts` 72/72 statements, 65/65 branches, 16/16 functions, 57/57 lines; `restore.ts` 156/156, 112/112, 26/26, and 123/123; branch copy and symlink policy 127/127, 85/85, 15/15, and 111/111; excluded-dependency detection 6/6, 11/11, 1/1, and 5/5. The first full rerun had one unrelated five-second merge-remote test timeout while TypeScript and lint ran concurrently; that test passed alone and the workflow's exact selection passed again with all 112 files.

Incremental capture follow-up on Windows Node v24.21.0: three runs over 1,000 tracked repository files produced a median of 80.01 ms with no changes and 139.40 ms with ten changed files, both below the 200 ms target. `drop()` is implemented for branch views and releases checkpoints plus unreferenced blobs; permanent Session deletion remains unavailable in the Session API, so there is no Session-delete path to call `drop()` automatically.

## Consequences

Checkpoint storage is observable and its cost is logged per operation, so a slow capture or a growing store can be measured instead of guessed. A merge preview survives until its branch is deleted, and a branch that cannot be restored is refused before a model request instead of after. The cross-platform workflow makes Windows, macOS and Linux behavior visible in CI, and the rewind audit fails closed on excluded dependencies and escaping symlinks.

## Alternatives considered

**Report storage by walking the workspace on demand.** Rejected: that measures the workspace, not what the store retains, and pays a full scan on every Settings view.

**Keep the merge preview in memory.** Rejected: closing the dialog would lose the review the user asked for, and the store already retains manifests per branch.

**Trust the cheap dependency check instead of rechecking before forking.** Rejected: a process that stopped before writing the turn-end event would leave a branch whose dependencies are never noticed.

The policy now supplies the latest retained manifest for the session branch to each checkpoint capture and caches that head during the process lifetime. On first use after restart it loads the latest compatible root checkpoint from the store. Final local validation for this change: 128 tests across the four affected package groups passed; the checkpoint capture and policy source files each passed 100% per-file coverage; host/client TypeScript build and targeted Oxlint passed.
