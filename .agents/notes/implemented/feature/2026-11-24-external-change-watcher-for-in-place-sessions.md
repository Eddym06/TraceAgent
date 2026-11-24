# Agent Note: External change watcher for in-place sessions

Status: implemented

## Problem

The change journal records the prior bytes of files that `ctx.fs` tools mutate. A shell command, another process, an external editor, or the user writes through no tool, so nothing records it. The shell comparison around `bash` and `pwsh` calls covers part of that and is discarded when two commands overlap. A file overwritten between turns, or during a turn while no command runs, left no trace; the 2026-09-28 loss was of that kind. An external write to a file a turn journaled also made the seal fail with `change-journal-after-read-failed`, with no explanation attached.

## Decision

An optional watcher (`changeJournal.externalWatch.enabled`, default `false`) runs one recursive `fs.watch` per in-place session inside a worker thread of `session-checkpoint-policy`. A tracker compares each reported path with an in-memory index (size, nanosecond mtime, inode, hash when read) and appends changes to an append-only timeline owned by `workspace-change-journal` (`<journal root>/<session>/external/changes-v1.jsonl`). The journal's turn records and `SESSION_FORMAT_VERSION` are untouched, so no migration exists and undo eligibility cannot change. Decisions, in order of consequence:

- **The timeline stores hashes, never bytes.** Restoring an overwritten file would need the content before the external write, which exists only if the file was journaled earlier. A hash gives detection and attribution; recovery is deferred.
- **Own writes are absorbed, not filtered by time.** `fs/before-mutate` marks a path in flight, `fs/after-mutate` and undo restores store the resulting state in the index flagged `own`. A later event that finds the same state is the echo. An external write that lands between the two events is absorbed too.
- **The writer is never named; the agent phase is.** `shell`, `tool` or `idle`, from a lookback of `batchMs` plus 250 ms, because the watcher reports late. Windows has no cheap per-file writer identity.
- **Loss is stated.** Overflow (a null file name from the OS), a worker that dies or stops answering, a deleted or moved root, and an index above `maxIndexFiles` each write a `gap` record and start a bounded verification walk. The walk finds changes with `source: "reconcile"` and a closing `gap` states `reconciled: true|false`. A dead watcher restarts with doubling delay up to `maxRestarts`.
- **Turn state.** `external-change-detected` (a journaled path changed outside a shell command) and `external-coverage-incomplete` are partial reasons: they inform, they do not block undo. An undo conflict carries `external: { at, change, phase }`, shown in the review dialog.
- **Nothing reaches the model.** Neither the timeline nor the reasons are in any model request, so the model-visible-implies-logged rule has nothing to add; the turn reasons are logged in the existing `undo` field of `turn/start` and `turn/end`.
- **Default off.** It has not run in a production session or on Linux or macOS. Enabling it is the owner's decision after use.

### Measurements (Windows 11, Node 24.21, 22 logical CPUs, NTFS, Defender on; 7.5 GB free memory)

Tree of 1,000 directories plus a `node_modules` of 20,000 files; the writers were separate processes.

| Option | Start | RSS after start | Burst of 5,000 writes in a 10k/40k-file tree | Notes |
|---|---|---|---|---|
| `fs.watch` recursive | 1 ms | 0-1 MB (4-5 MB at the end) | 861 and 1,091 paths seen (17-22%); 182 and 194 events with a null name | losses are signalled; 3,000 writes at about 400/s were all seen |
| chokidar 4.0.3, `node_modules` ignored | 2.5 s (10k), 9.4 s (40k) | 115 MB (10k), 441 MB (40k) | 1,703 and 3,503 paths seen; p50 latency 7-9 s | one handle per directory; no overflow signal |
| Bounded `lstat` walk | none | 10-43 MB | not event-based | 430-650 ms (10k files), 1.7-2.2 s (40k) per sweep |

`fs.watch` in the main thread cost about 3.1 s of CPU for 10,000 files written into the excluded `node_modules` and held the loop at 43-52 ms lag. In a worker thread the main loop lag stayed at 19 ms against a 17 ms baseline. A worker is ready in about 20 ms and stops in about 1 ms. These are single runs per cell except the flood, which was run twice. `@parcel/watcher` is not installed and was not measured.

Nothing was measured on Linux or macOS, and no figure above is extrapolated to them.

## Alternatives considered

**chokidar** (already in the repository). It keeps a handle per directory, starts in seconds with hundreds of megabytes on large trees, and drops events without a signal, so the gap record could not be honest. It deletes no owned code here, because verification and attribution are needed either way, which is the condition the dependency policy sets.

**@parcel/watcher.** A native addon with OS-level ignore globs. Adding a native dependency to measure it was not justified before the main-thread-free `fs.watch` result; revisit if overflow on very large trees proves common.

**Polling by mtime and size only.** 0.4-2.2 s per sweep in the main process and no event timing, so attribution to a command window would be impossible. It remains the verification walk.

**Storing the bytes of every changed file.** It would make external overwrites recoverable but turns the proportional-cost journal into a copy of whatever other processes write, including build output. Deferred.

**Putting the timeline in turn records.** It would need a journal format change and would risk making turns non-undoable. A separate file avoids both.

## Consequences

Buys: a timeline of external changes with times, hashes and the agent phase; stated coverage gaps; an explanation for undo conflicts and for turns whose seal failed because of an external write. Costs: one worker thread and an index of up to 100,000 entries per watched session, `fs.watch` events processed for excluded directories inside the worker, about 20 ms added to the first turn of a session, and roughly 0.3 ms of worker CPU per event.

It does not cover: writes by another process between the agent's mutation and absorption, same-size rewrites that keep the nanosecond mtime unless a hash is known, links and junctions and anything outside the root, changes while no watcher runs, recovery of overwritten content, or event loss behavior off Windows. Owner decisions made conservatively: default off, hashes only, partial rather than unavailable for the new reasons.

## Testing

Real files, real worker threads and separate writer processes, in private temporary directories: `external-watch.spec.ts`, `external-watch-edges.spec.ts` (atomic saves, type swaps, junctions including a loop, 429-character paths, Unicode, case, empty and oversized files, locked files, clocks, two writers, a 4,000-file burst with real overflow, a seeded property replay), `external-watch-lifecycle.spec.ts` (watcher death, restart budget, root deleted or moved, timeline write failure, reopen, disposal), `external-watch-faults.spec.ts` (injected filesystem and worker failures), `external-watch-registry.spec.ts`, `external-turn-marks.spec.ts`, `external-watch.integration.spec.ts` (real agent loop, in-place journal and undo, option off, config errors, disposal), and `external.spec.ts` in the journal. No keyless recorded-session snapshot changes, because the option is off by default and nothing is model-visible; none was refreshed.
