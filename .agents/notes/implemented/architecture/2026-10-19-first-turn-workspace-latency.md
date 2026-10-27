# Agent Note: Take the workspace copy and capture out of the first turn's wait

Status: implemented

## Problem

A new session's first turn built an isolated copy of the workspace, captured its state for rewind, and only then called the model. On a 23,114-file, 338 MB workspace (Windows, Node 22.17) the model request left at 41.9 s and the answer arrived at about 44 s. A CPU profile of the 42 s showed 6 s of work and 36 s of waiting; the waiting was a sequential copy of one file after another, 28 s of it.

The capture that followed took 11.6 s and then failed. Every capture of that workspace logged `ok: false` in `checkpoint-perf.jsonl`: the scan opened every file at once and exhausted file descriptors, so the turn silently ran as non-rewindable. The capture also read each file twice (scan and verification), kept all 338 MB in memory, and wrote its 23,114 blobs one after another.

An MCP server launched through `npx` added more: the plugin held activation until each server had connected and listed its tools, and `npx` alone takes 8.3–8.9 s per launch even with a warm cache.

## Decision

The first turn waits for as little as it can, and work that can happen earlier happens earlier, at a priority that yields to the user.

### Parallel, bounded copy

`copyWorkspaceTree` scans the tree first (parallel `readdir`, so an unsupported entry fails before anything is written), creates directories, then copies files and recreates symlinks in parallel through an `IoLimiter`. Without a limiter it runs one operation at a time. `copyFile` already carries permission bits, so no per-file `chmod` follows; files are not `stat`ed unless a caller needs the record (a size cap, preserving times, or a later sync). Absolute symlinks are rebased to the view's final directory, not the staging directory.

### Standby copies

`prepareSpares` keeps a full copy of each recently used workspace under `viewsRoot/.spares` and the tree record that produced it. `create` claims it with one `rename` and applies `syncWorkspaceTree`: recopy files whose size, modification time, or mode changed, remove what vanished, recreate links whose rebased target differs. A claim that fails for any reason falls back to a full copy. Cancelled preparations rename their partial copy aside instead of deleting it; the next preparation deletes it, so shutdown never waits on a recursive delete.

### Capture

The scan is bounded through the same limiter family (32 wide by default), blobs are written in parallel, and the verification pass rereads only the files the scan read. A per-scope hash index, keyed by path, size, and modification time rounded to a millisecond, lets a capture of another branch view of the same workspace read only changed files; it confirms the blob exists from one listing per prefix directory. `seedHashIndex` fills the index without a lease or a manifest. Seeding does not use `capture` because every capture holds the store's maintenance lease, which a turn's capture waits ten seconds for and then fails on.

### Resource governor

The policy plugin owns an adaptive budget of concurrent filesystem tasks. CPU use across cores, this process's event-loop delay, and free memory are sampled; any one over its limit halves the budget, all three comfortable grow it by an eighth of the range. Foreground work, which a user waits for, may use every slot. Background work uses at most half, runs only while no foreground task is running or queued, waits for a calm moment before starting, and pauses between tasks in gentle mode. Disposal rejects queued tasks, lets running ones finish, and stops the orphan-view scan between views.

### In-place mode for large workspaces

Every step above still costs time proportional to the workspace, and a session on a 34 GB folder would copy 34 GB before its first request. The policy plugin therefore measures a workspace before isolating it (`measureWorkspace`, stopping at the first limit passed) and, past 256 MiB or 20,000 files in `auto` mode, runs the session in place: no copy, no checkpoint, the turn marked not rewindable with the reason `workspace-too-large` (or `isolation-disabled`). The decision is made once per session and the chat shows it as a pill. Tools already fall back to the real workspace when a session has no view.

### Warm sessions and MCP

A session created with a workspace and an empty log (`session.seq === 0`, a counter, not an event read) starts building its view at once; the turn joins the work in flight. The plugin remembers recent workspaces, refreshes their standby copies and hash index shortly after startup, and again after each view it creates.

The MCP client takes a `startup` mode. `background` finishes activation immediately and registers tools when the server connects, through the path a reconnect uses; `blocking` keeps the earlier wait. Omitted, it is `blocking` when `failOnStartupError` is set and `background` otherwise; `failOnStartupError` with an explicit `background` fails at load. The launcher stays the user's choice: `npx` and `node` entries use the same fields.

## Alternatives considered

**A native (Rust) copier.** The floor is the disk, not the language: `robocopy /MT:32` copied the same tree in 7.2 s and bounded parallel Node in 7.7–8.3 s, at every concurrency from 8 to 32 and every libuv thread-pool size from 4 to 32. A native copier would make the same system calls. Only copy-on-write would change the cost, and NTFS has none.

**Hardlinks or a shared tree.** A view is written by the agent; a hardlink writes through to the user's workspace.

**Excluding directories from the copy.** Rejected by the requirement that the view contain the whole workspace.

**Letting the turn start before the view exists.** The turn start event records the checkpoint manifest and tools resolve the view's path, so the turn would need a changed event contract or tools that wait. Creating the view earlier, and making it cheap, keeps the contract.

**Task duration as a congestion signal.** Implemented and measured, then removed. It compared the average governed task with the fastest seen; a copy is slower than a directory listing by nature, so the governor read the copy phase as a saturated disk and fell to two concurrent tasks at 20–45% CPU, stretching a 12.8 s copy to 17.1 s. Duration says what was queued, not the state of the disk.

**Shared priority between foreground and background.** Implemented and measured, then replaced by strict priority. Background standby preparation and seeding began as soon as a view existed and competed with the turn's capture for the same disk; a cold capture took 71.8 s instead of 19.5 s.

**Seeding through `capture`.** It holds the maintenance lease for its whole duration (see above), so a background seed could fail a turn's checkpoint.

**Always isolating.** A first message in a 1.3 GB workspace took 73 s (60 s of it a cold hash) and 11 s once warm; in place it takes 2.1 s. Rewind and isolation are given up for large workspaces by default; `isolation.mode: always` restores them.

**Replacing `npx` with `node` in the MCP entry.** Faster (0.54 s against 8.5 s) but not a choice for the harness: many servers ship only as `npx` commands. Background startup removes the wait for either launcher without touching the user's configuration.

**Awaiting the orphan-view scan on shutdown.** The scan deletes whole views and can run for minutes; shutdown stops it between views instead.

## Consequences

Measured on the workspace above, from process start to the model request (answer about 2 s later):

| Case | Model request leaves at |
|---|---|
| Earlier behavior | 41.9 s (capture failing) |
| Hash index warm, no standby copy | 19.4–19.9 s |
| Hash index warm, standby copy prepared | 9.0 s |
| One-file workspace | 2.3 s |

A first capture of a workspace under a scope reads and hashes everything: 19.5 s measured in isolation, once. A standby copy costs the disk of the workspace it covers, up to `spares.max` of them, capped by `spares.maxBytes`. A hash is trusted by path, size, and modification time, so a file rewritten with identical size and timestamp reports its earlier content, the same assumption incremental capture already makes within one root.

With `startup: background`, a request sent before an MCP server connects does not list its tools, and the first discovery changes the tool-definition prefix once. A one-file workspace with a `npx`-launched server reaches the model at 3.3–3.6 s instead of 6.7 s.

The policy package's tests mounted the plugin on the developer's real data home, and the plugin's orphan scan treats every view as orphaned when the test persistence lists no sessions. Those mounts now use private directories.

## Verification

Branch view, policy, and MCP client sources are at 100% statement, branch, function, and line coverage; the checkpoint store is at its earlier level. The checkpoint store's `resilience.spec.ts` (two tests, a Windows process-start probe) and the MCP end-to-end suite fail identically without these changes. The measurements above come from `--profile headless` runs with a `fetch` probe marking the first model request.
