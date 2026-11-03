# Agent Note: Workspace checkpoints at turn boundaries

Status: implemented

## Problem

A session could not be rewound to a turn boundary: the loop recorded turns without a durable workspace baseline, so a later branch had nothing to restore, and a capture that failed could not stop the model from running on a workspace it could not restore.

## Decision

`session-checkpoint-policy` installs `workspaceBranchViews` and a turn-checkpoint event. Before appending `turn/start`, agent-loop requests a capture of the session's physical branch view. The store takes the maintenance and workspace mutation leases, captures a verified baseline, releases maintenance, and keeps the workspace lease until the turn ends. The `turn/start` event records `checkpointManifestId` and `rewindable`; older events remain readable. The existing `llm/stream` durability boundary flushes the session log before model dispatch. A real JSONL integration test reopens the log and manifest before the model receives its request.

If the workspace is absent, the turn is marked non-rewindable. Capture failures are recorded with a reason and block model dispatch. Cancellation before `turn/start` or a rejected append abandons the baseline, releasing the lease and retention. The lease health is checked at each step. The physical view remains separate from the logical session `cwd`.

## Measurement

`node --import tsx scripts/benchmark-turn-checkpoint.mjs` on Windows with Node v24.21.0, synthetic 16 KiB files:

| Files | Cold capture | Unchanged capture |
| ---: | ---: | ---: |
| 100 | 1025.96 ms | 91.72 ms |
| 1,000 | 3342.14 ms | 1344.66 ms |
| 3,000 | 10022.17 ms | 4228.53 ms |

The 1,000-file unchanged capture exceeds the requested 500 ms target. This is a known performance limit of the two-pass, full-content verification on this Windows machine. `node_modules` is excluded by default as decided in Fase 0.

## Verification

- Targeted TypeScript project build passed.
- `oxlint` passed on changed turn lifecycle and policy files.
- 30 test files passed: 490 tests passed, one existing skipped.
- Added source coverage: 608/608 statements, 333/333 branches, 107/107 functions, 517/517 lines (100%).

## Consequences

Every turn records a manifest id and its rewindability, so a later resubmission can fork from the chosen turn. A capture failure marks the turn non-rewindable and blocks model dispatch instead of running against a workspace that cannot be restored. The workspace lease is held for the whole turn, so no second session captures the same physical view meanwhile.

## Alternatives considered

**Capture lazily, when a rewind is requested.** Rejected: the workspace has already changed by then, so the baseline would not describe the turn it must restore.

**Trust the first scan without the verification pass.** Rejected: a change made during the scan would be restored as if it were the turn's state.

## Remaining integration

Fase 4 must make resubmission ask the server to fork the workspace from the selected turn's manifest before the new conversation runs. Fase 6 must reconcile retained manifests after interrupted persistence and define cleanup for permanently deleted branches.
