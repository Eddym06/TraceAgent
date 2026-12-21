---
description: "Semantic session durability checkpoints for users and maintainers deploying persisted agents that must not lose a model request or tool side effect on crash."
kind: "package-reference"
---

# @eddym06/traceagent-session-checkpoint-policy

English | [Español](README.es.md)

## Summary

Use this package beside a session persistence backend to make work durable before a model request, before a top-level tool can have external effects, and before the next agent step. Turn checkpoints also clean up branch views whose session is absent from persistence; a new session's view, standby copy, and hash index are prepared ahead of its first turn under a resource governor. Checkpoint failures are fail-closed. A session that runs in place journals the files its tools mutate and restores a suffix of turns on request. It adds no prompt or tool schema.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in any composition that persists sessions and must survive a crash without redoing or losing work. Persistence and checkpoint scheduling are separate plugins: a backend stores the event log, and this policy decides when the store must be flushed.

### When to choose it

Choose it for every persisted agent that can be interrupted — a crash between a recorded tool call and its result, or between a model request and its response, is exactly the failure this policy contains. Loading a backend without it is valid but weaker: events still inside the backend's batching window or an outstanding write can be lost. Skip the policy when nothing persists sessions, or when a specialized deployment deliberately replaces the checkpoint schedule.

### Minimal configuration

Every field is optional; the plugin is a single load beside one persistence backend:

```yaml
- id: session-persistence
  name: '@eddym06/traceagent-session-persistence-jsonl'

- id: session-checkpoints
  name: '@eddym06/traceagent-session-checkpoint-policy'
```

| Field | Default | Meaning |
|---|---|---|
| `storePath` / `viewsRoot` / `performanceLogPath` | under the data home | Checkpoint store, branch views, and checkpoint timing log locations |
| `isolation.mode` / `isolation.maxBytes` / `isolation.maxFiles` | `never` / 256 MiB / 20,000 | `never` (default) works on the real folder; `auto` isolates a workspace in a copy only while it is within both limits; `always` isolates every one. A workspace that is not isolated runs in place: no copy and no checkpoint, and its turns are journaled for undo instead (`workspace-too-large` or `isolation-disabled`). `spares` and `warmNewSessions` only matter when isolation is on; with `never` no standby copies are made |
| `warmNewSessions` | `true` | Build a session's workspace view when the session is created with a workspace and an empty log, so the first turn finds it ready |
| `spares.enabled` / `spares.max` / `spares.maxBytes` / `spares.root` | `true` / `2` / 2 GiB / `viewsRoot/.spares` | Standby workspace copies: how many, the largest workspace copied into one, and where |
| `prewarmDelayMs` | `2000` | Wait after startup before standby copies of recently used workspaces are prepared |
| `resources.maxConcurrency` / `resources.minConcurrency` | `16` / `4` | Most and fewest filesystem tasks the governor allows at once |
| `resources.busyCpu` / `resources.busyLoopLagMs` / `resources.lowMemoryFraction` | `0.85` / `80` / `0.1` | CPU share, event-loop delay in milliseconds, and free-memory share at which the machine counts as busy |
| `resources.sampleMs` / `resources.backgroundYieldMs` | `500` / `25` | Sampling period, and the pause between background tasks while the governor is in gentle mode |
| `changeJournal.enabled` / `changeJournal.root` | `true` / `change-journal` under the data home | Journal in-place turns so they can be undone; disabling removes undo for this deployment |
| `changeJournal.limits.maxFileBytes` / `.maxFilesPerTurn` / `.maxBytesPerSession` | 32 MiB / 2000 / 1 GiB | Capture caps; a file or turn past one proceeds unrecorded and reports the turn as limited |
| `changeJournal.exclusions.directories` / `.extensions` | dependency directories / model formats | Replace the respective default exclusion list; excluded mutations are not read or retained and make the turn unavailable for complete undo |
| `changeJournal.externalSnapshot.enabled` / `.maxBytes` / `.maxFiles` / `.maxConcurrent` / `.maxListed` / `.tellModel` | `true` / 128 MiB / 2000 / 2 / 50 / `true` | Bound temporary before/after comparisons around synchronous `bash` and `pwsh` tools; the journal's per-file byte limit also applies |
| `changeJournal.untracked` | shipped classification | Override the coverage class of one tool by name; see [Tool coverage](#tool-coverage) |

Invalid values fail when the plugin loads, naming the field.

### Resource governor

Checkpoint scans, blob writes, view copies, and background preparation share one budget of concurrent filesystem tasks. Every sample period the governor measures CPU use across all cores, this process's event-loop delay, and free memory: any one over its limit halves the budget (down to `minConcurrency`), and all three comfortably under it grow the budget by one eighth of the range. The mode is `fast` at 75% of the maximum or more, `gentle` at a quarter or less, and `steady` between. Foreground work, which a user is waiting for, may use every slot. Background work — refreshing a standby copy and hashing a workspace ahead of time — uses at most half of them, starts only while no foreground task is running or queued, waits for a calm moment before beginning, and pauses `backgroundYieldMs` between tasks while the mode is gentle. Disposing the plugin rejects queued tasks, lets running ones finish, and stops the orphan-view scan between views.

### Standby copies and first-turn latency

A turn starts by building the session's workspace view and capturing its state. Three mechanisms keep that off the user's wait: the view is created when the session is created, the standby copy turns the full copy into a rename plus a delta, and the hash index lets the capture read only changed files. After a view is created and shortly after startup, the plugin refreshes the standby copy and seeds the hash index at background priority. Each of them is a cache of the workspace: a standby copy holds one more copy of every workspace it covers, and the first session in a workspace still pays the full copy and a full hash.

### What becomes durable

Three barriers are checkpointed. The model request is flushed before the adapter stream is constructed, so a crash before a response cannot replay an unpersisted request. A top-level tool call is flushed before the tool body runs, so a recorded call is durable before any external side effect; nested tool dispatches reuse the outer call's checkpoint. At each `agent/pre-step` boundary, everything the preceding step committed — its response and ordered tool results — is flushed before the next request is derived.

### Observable behavior and failures

After a checkpoint, the checkpointed work is durable: resume restores it from the store like any persisted session. If cancellation lands while a tool checkpoint flush is pending, the wrapper returns the canonical `ABORTED_BEFORE_DISPATCH` result and never enters the tool body. A checkpoint rejection is fail-closed at both boundaries — the adapter or top-level tool body does not run — and a step-boundary rejection fails the turn before another request starts.

### In-place change journal and undo

A session whose workspace is not isolated has no copy to rewind, so its turns are journaled instead. Each in-place turn records the bytes and hash of every file a tool mutates immediately before the mutation, and the hash of each of those paths when the turn ends; the turn's logged `undo` field says whether it is fully tracked, partially tracked, or unavailable. `workspaceUndo.undo({ sessionId, fromTurn })` then restores that turn and every later one from those bytes.

The journal excludes `node_modules`, `.venv`, `venv`, `__pycache__`, and VCS directories, plus `.pt`, `.pth`, `.safetensors`, `.gguf`, `.ckpt`, `.trama`, `.onnx`, `.npy`, `.npz`, `.pkl`, `.pickle`, and `.parquet` files by default. Matching ignores case. An excluded mutation records a durable capture limit without reading the file; it cannot be restored from that entry. Each configured list replaces its default, and an empty list includes all names in that category. These exclusions apply to the in-place journal only, not to isolated workspace copies or checkpoint scans.

Isolated views and checkpoints use their own standard exclusions. If an excluded asset appears in an isolated view, the turn reports `assets-excluded` instead of promising a complete rewind.

| Switch | Default | Meaning |
|---|---|---|
| `fromTurn` | required | Undo this turn and every later recorded turn; earlier turns stay applied |
| `paths` | all | Restore only these journal-relative paths; a selection that leaves a restorable path behind does not consume the turns |
| `dryRun` | `false` | Report the plan without writing |
| `force` | `false` | Restore over a path the user changed after the turn |
| `partial` | `false` | Restore the paths without conflicts and report the rest, instead of leaving the workspace untouched |
| `allowLimited` | `false` | Select turns whose journal hit a coverage limit |
| `retryConflicts` | `false` | Retry only the paths an earlier `partial` undo left in conflict, on the turns it already consumed |

Two policies keep the restore honest. Without `partial` the undo is all-or-nothing: a conflict found during planning or writing rolls back every applied path and leaves the turns restorable. With `partial` the paths without conflicts are restored and the turns are consumed as `mode: 'partial'` with the conflicted paths recorded, so a retry reports `already-undone` instead of rediscovering them. `allowLimited` is a separate question — whether a turn that could not capture everything may be selected at all — and a turn whose after state could not be read is refused either way.

`paths` is the per-file review path. It classifies the full suffix, restores only the named paths, and leaves the turns restorable unless the selection covers every path that still needs a write. A path already at its target is skipped rather than reported as a conflict, so reviewing the remaining files finishes the turn. A recovery plan written by a path-scoped apply carries `consume: false`, so a crash before the last selected write cannot mark a kept path undone.

`retryConflicts` is what a user reaches for after a `partial` undo: it selects turns already marked `mode: 'partial'`, reconsiders only the paths that marker lists, applies the same plan, judgement, and rollback rules, and rewrites the marker to `mode: 'all'` once none of those paths conflict. Selecting turns that no partial undo consumed fails with `not-partial`, and the retry is still all-or-nothing unless the caller also passes `partial`.

A turn whose process died before sealing never becomes `turn-open` forever: startup sweeps the journal once and records the `interrupted` limit on every unsealed turn, so an undo reports `turn-interrupted` and accepts the range only with `allowLimited`. Because an interrupted turn has no recorded after state, restoring it also needs `force` or `partial`.

A mutation that reaches the filesystem without an owning open in-place turn — the user saving a file from the editor, or any writer the tracker cannot attribute — marks every open turn partially tracked with `unattributed-mutation`. That is deliberately conservative: the restore may be incomplete, so the state says so instead of promising a full undo.

### External change watcher

`changeJournal.externalWatch.enabled` (default `false`) starts one recursive watcher per in-place session. It reports changes that no `ctx.fs` tool made: shell commands, other processes, an external editor, the user. The watcher runs in a worker thread so a burst of events (a package install) does not stall the event loop. Each reported path is compared with an in-memory index (size, nanosecond mtime, inode, and a SHA-256 where one was read) and appended to the session's external timeline, `<journal root>/<session>/external/changes-v1.jsonl`, with the entry type, the hash before (when known) and after, and the agent phase: `shell` while a command ran, `tool` while another tool ran, `idle` otherwise. The writer is never identified; `idle` does not prove that no process the agent started was running.

The agent's own writes are absorbed: `fs/before-mutate` marks the path in flight, `fs/after-mutate` and undo restores record its new state in the index, so the echo of the write is not a change. An external write that lands between those two events is absorbed too.

Event loss is never silent. A watcher overflow, a worker that dies or stops answering, a deleted or moved root, and an index above `maxIndexFiles` each append a `gap` record and start a bounded verification walk (excluded directories skipped, links never followed, `maxWalkMs`). The walk appends what it finds with `source: "reconcile"`, then a second `gap` record with `reconciled: true`, or `reconciled: false` when it could not cover the workspace. A dead watcher restarts with doubling delay up to `maxRestarts`, then coverage is `failed`.

A turn becomes partial with `external-change-detected` when the watcher saw, outside a shell command, a change to a path the turn journaled, and with `external-coverage-incomplete` when coverage was degraded at the turn's end or no watcher could start. Neither reason makes a turn unrestorable. An undo conflict (`content-changed`, `recreated`, `shell-origin-unknown`) carries `external: { at, change, phase }` from the latest record since the turn began, and the review dialog appends the phase to the reason. The service `workspaceExternalChanges` exposes `{ timeline, watchers }`.

Excluded directories (`node_modules`, `.venv`, the model-asset extensions of the journal exclusions) are neither indexed nor reported; an excluded extension outside them is reported without a hash.

### Tool coverage

Direct mutation hooks cover `ctx.fs`; every tool is classified before it runs and a turn records the tools that may write elsewhere. The name lands in the turn record (`untrackedTools`, at most 20) and in its logged `undo` state, and an undo report repeats it in `untracked`.

For local synchronous `bash` and `pwsh` calls, a bounded comparison reads eligible files before and after the call and journals prior bytes only for changed paths. Entries carry `origin: 'shell-comparison'`: the comparison cannot distinguish the shell from concurrent writers, and the turn remains partial with `shell-not-tracked`. Excluded, oversized, over-budget, symbolic-link, or unreadable paths are not reliably captured; persistent terminals, background processes, external editors, and writes outside the workspace are not covered. If a snapshot fails, the shell still runs and remains marked untracked. The two in-memory snapshots can each use up to the configured byte cap. Never infer full coverage or a verified writer from a comparison.

The comparison also names what each call created, modified, or deleted, in `changedFiles` of the result's presentation metadata, so the chat shows it under the command. With `tellModel`, the result also starts with one bracketed line naming the same paths, so the model can notice an overwrite. Files past the byte or file limits are compared by version, so they are named even though their content cannot be restored. At most `maxListed` paths are listed and the rest are counted. Excluded directories and the data home, when it sits inside the workspace, are never compared.

`terminal_send` is compared the same way, for what changes before the call returns. Background jobs are not.

Within one turn, later comparisons reuse unchanged bytes by the filesystem's version token; the cache is released when the turn ends or the plugin is disposed. Captured shell paths also emit a filesystem observation so the Files view can refresh after the command. When a tracked filesystem tool reports the version produced by a mutation, sealing verifies that version before and after reading. If another writer changed that path in the meantime, the turn becomes unavailable for undo instead of treating the external edit as the agent's final state. This check requires a mutation observation and does not identify the external writer. At most `maxConcurrent` comparisons run at once and at most that many session baselines are cached. A shell call that exceeds the concurrency bound runs without comparison and stays marked untracked. Overlapping shell calls in the same workspace invalidate their comparisons; if an overlap starts while entries are being saved, earlier entries can remain and still carry the unverified origin label.

| Classification | Reason recorded | Tools |
|---|---|---|
| `fs-tracked` | none | `write`, `edit`, `replace_lines`, `delete`, `str_replace_editor`, `multi_file_edit`, `patch`, `ast_replace`, `lsp_rename`, `lsp_code_action`, `move_file`, `copy_file`, `make_dir` |
| `read-only` | none | Readers and session-side state: `read`, `glob`, `grep`, `file_info`, `lsp`, web, todo, goals, schedules, memory, `propose_next_actions`, `show_widget`, session queries |
| `shell-not-tracked` | `shell-not-tracked` | `bash`, `pwsh`, terminal control, `job_kill` |
| `code-exec-not-tracked` | `code-exec-not-tracked` | `run_code`, `run_tests`, `cordis_*` execution, every `browser_*` tool |
| `subagent-not-tracked` | `subagent-not-tracked` | `subagent`, `workflow`, `ralph`, team messaging |
| `mcp-not-tracked` | `mcp-not-tracked` | every `mcp__<server>__<tool>` name |
| `tool-not-tracked` | `tool-not-tracked` | `trace_prepare`, `checkpoint_restore`, and any name this deployment does not classify |

The default table covers every tool this repository registers, and a test fails when a registered tool is missing from it. `changeJournal.untracked` overrides one name when a deployment adds a tool that writes through `ctx.fs`. An unlisted tool counts as `tool-not-tracked`, so a custom tool never makes a turn look fully undoable by accident.

A restore writes a durable recovery plan before its first write (the current bytes of every path it may touch), applies each path under a version guard so a concurrent edit becomes a conflict instead of an overwrite, and deletes the plan on success. A process that dies mid-restore leaves the plan behind; startup recovery finishes it by restoring the paths that still match the recorded state and reporting the rest as conflicts. An undo and a turn opening its journal exclude each other through a per-session lock whose ownership is handed to a waiting turn inside the undo's own release, so no restore can start between the wait and the turn's registration.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains how the policy joins the loop and the persistence seam; the observable contract is covered in [Use this package](#use-this-package).

### Design concept

The plugin composes three durability seams with the workspace-turn machinery. The durability part is listener-only and stateless: it wraps `llm/stream` so the downstream stream is not constructed until the live session's buffered request events are durable, wraps `tools/execute` after pre-execute policy and guards so a top-level tool body runs only after its recorded call is durable, and listens to `agent/pre-step` to persist the preceding response/result batch before request derivation. The session store's flush is the shared durability barrier; concurrent tool checkpoints serialize through it and cannot duplicate sequence numbers.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `apply` installs the three checkpoint listeners, the workspace turn service, and the background preparer |
| [`src/change-journal.ts`](src/change-journal.ts) | In-place turn attribution: maps a tool execution to its session, captures each mutation, and classifies partial coverage |
| [`src/undo.ts`](src/undo.ts) | Undo planner and applier: turn-suffix selection, conflict judgement, durable recovery plan, rollback, and the per-session lock |
| [`src/resource-governor.ts`](src/resource-governor.ts) | Pressure sampling, adaptive concurrency budget, priority limiters |
| — | No runtime invariant companion is published; checkpoint ordering is enforced at the intercepted waterfall and persistence seams, and the governor's budget is derived from its own samples rather than from an independent observation that could diverge. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the durability model to the seam it joins and the shipped backends.

- [Session persistence subsystem](../../../docs/subsystems/persistence.md) — the flush checkpoint, batching window, and crash recovery every backend shares.
- [Session package map](../README.md) — adjacent persistence, projection, title, and telemetry packages.
- [Session persistence seam](../session-persistence/README.md) — the `ctx.sessionPersistence` service this policy flushes through.
- [JSONL persistence backend](../session-persistence-jsonl/README.md) — the shipped backend this policy is usually loaded beside.

-----

<a id="model-experience"></a>
## Model Experience

### Interrupted calls

#### What the model sees

The plugin adds no prompt or tool schema; with `externalSnapshot.tellModel` it starts a terminal result with the changed-files line. A hard crash after a tool checkpoint but before its result leaves a durable unmatched call; session recovery supplies the model-visible `TOOL_OUTCOME_UNKNOWN` result owned by `ta-session`. The message permits retry for read-only or idempotent work and requires state verification or user confirmation for calls that may have side effects.

#### Token effect

Successful checkpoints add no tokens and do not change the request. Recovery adds one short tool-result message to balance the interrupted transcript.

#### KV Cache effect

The repair result is appended after the reusable prefix, so it does not invalidate earlier cache entries.

## Known Limitations and Deferred Work

- The external change watcher is off by default and has not run in a production session. It never identifies a writer: Windows offers no cheap per-file writer identity, so `phase` only says what the agent was doing; a change within 250 ms after a tool ended is attributed to that tool.
- A write by another process between the agent's `fs/before-mutate` and the tracker's absorption of the result is absorbed as the agent's own; a rewrite with the same size, the same nanosecond mtime and the same inode is seen only when a hash is already known for the path.
- Links, junctions and directories outside the workspace are not watched or followed; a link is one index entry. Windows 8.3 short names, FIFOs and devices are indexed by metadata only.
- Changes made while no watcher ran (before a restart, between a dispose and the next start) are not recoverable; the next start appends a `watch-started` gap. After `maxRestarts` failures a session stays without coverage until it is reopened.
- The timeline keeps no file bytes: an external overwrite cannot be restored from it, and the agent's own version of an overwritten file is not stored. Only the hash is kept.
- Neither the timeline nor the new turn reasons reach the model.
- Event-loss behavior of `fs.watch` on Linux and macOS was not measured; only Windows was.

<a id="known-limitations-and-deferred-work"></a>


These limits define where the policy's durability guarantee stops. They are current package constraints, not a task backlog.

- **Durable execution intent, not exactly-once effects** — the policy records that a call was dispatched, not that its external effect completed. Side-effecting tools should forward `exec.callId` as an idempotency key when their provider supports one.
- **No checkpoint inside an active model attempt** — a hard crash may lose transient Assistant frames that have not reached their durable `assistant/message` or `assistant/attempt` settlement.
- **Unknown outcome, not automatic retry** — a persisted call without a result cannot prove whether its external effect completed, so recovery records an unknown outcome instead of retrying.
- **The governor senses the machine, not the disk** — CPU, event-loop delay, and free memory are measured; disk saturation is not, because the duration of governed tasks mixes directory listings with file copies and says nothing about the disk. A host with a slow shared disk should lower `resources.maxConcurrency`.
- **Standby copies are recomputed each preparation, not watched** — a workspace edited after its copy was prepared costs the delta when a session claims it.
- **The journal covers the filesystem seam only** — shell commands, subprocesses, external MCP servers, and subagent work do not pass through it, so a mutation they make is not journaled; a turn with such a mutation reports partial coverage and its undo refuses that turn unless `allowLimited` is set.
- **Only regular files are journaled** — directory creation and recursive removal are outside the format, and a file past `changeJournal.limits.maxFileBytes` proceeds unrecorded.
- **Permission bits are recorded but not restored** — the filesystem seam exposes no permission change, so a report always says `modeRestored: false`.
- **An undo consumes the turns it restores** — the range is marked undone, and a later `fromTurn` that mixes undone and restorable turns is refused rather than partially applied.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
