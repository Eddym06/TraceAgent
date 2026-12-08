# Agent Note: A flush confirms the bytes a write left behind

Status: implemented

## Problem

The external timeline records a path when the batch that named it is processed, by reading the file at that moment. Nothing reads the path again unless a later event names it, so a write that lands after the event announcing it leaves the record holding the bytes from before that write. The record then disagrees with the file for the rest of the session.

Linux makes this frequent. Measured with the same 90 random operations over six names (four milliseconds apart, so bursts are not the cause), Node's recursive watcher delivered 79 events on Linux and 145 on Windows; on Linux four of the six paths received no event after their last write, on Windows three. The property test `external-watch-edges` reports it as `sub/d.txt` recorded `modified` while the file is gone, `c.txt` with no record at all, and `a.txt` recorded `created` while absent. The two `external-turn-marks` cases follow from the same gap: with no external record, the turn carries no `external-change-detected` reason and the undo conflict carries no `external` annotation.

The effect is not confined to tests: undo conflict detection and the external-change flag read those hashes.

## Decision

`processBatch` adds the paths it reported to `unsettledPaths`, and `flush()` — after draining the watcher and the queue, as it already did — re-reads them, appending only what differs from the index. Agreement clears a path from the set; a difference keeps it for the next flush, which is the next chance to read the bytes that are there by then. `onLoss` clears the set, because the restart reconciles the whole workspace and a re-read would credit watcher records to a watcher that is gone.

`flush` therefore means: the queue drained, and the paths the watcher reported now agree with the files as read.

Two `external-turn-marks` cases describe path correlation across spellings (`late.txt` reported by the watcher, `LATE.txt` journalled by the shell comparison; `A.TXT` in the timeline, `a.txt` in the conflict). `pathKey` folds case by the platform default, which is case-insensitive only on Windows and macOS, so those two cases now run only where that default folds — `it.skipIf(!FILESYSTEM_IGNORES_CASE)`.

## Consequences

- The external timeline converges on Linux. The package's Linux lane reports 437 passed and 5 skipped of 442, where it previously reported 5 failures.
- A flush costs one extra read per path whose bytes are not yet confirmed. The set is bounded by the paths the batches reported (the worker caps a batch at `maxBatchPaths`), and continuous external churn keeps re-reading the paths that still differ.
- Skipping the two spelling cases means the case-folding rule is asserted on Windows and macOS only, which is where the filesystem makes two spellings one file.
- A re-read can record a child path before the record describing its parent's type change, so `external-watch-edges`' type-swap case waits for both records instead of waiting for the child and then asserting the parent.
- The package's full-suite Windows run fails one test under load (`undo.spec.ts > restores twenty mixed paths to the initial tree hash`) with or without this change; that test and `external-watch-faults` both pass in isolation, so the failure is a pre-existing load-dependent flake in this host's full-package run.

## Alternatives considered

- **A settle timer that re-reads after the watcher goes quiet.** Rejected: one more timer to arm, clear, and tear down, while `flush` already exists as the barrier a caller uses to ask whether the timeline agrees.
- **Reconciling the whole workspace on every flush.** Rejected: a full walk per flush, when only the reported paths can have changed.
- **Skipping the property cases on Linux, as with the spelling cases.** Rejected: the stale hash is a real risk to undo and conflict detection, not a platform-specific reading of a correct record.
- **Making the worker deliver more events.** Rejected: the delivery rate is Node's implementation of a recursive watch on this platform, not something the tracker can choose.
