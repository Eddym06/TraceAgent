---
description: "Record the prior state of every file a turn mutates in an in-place workspace, and report which turns cannot be undone."
kind: "package-reference"
---

# @eddym06/traceagent-workspace-change-journal

English | [Español](README.es.md)

## Summary

An in-place session has no isolated copy to fork from, so restoring a turn means restoring the real workspace. This package records the bytes, mode, and hash of each file immediately before a filesystem tool mutates it, then records the after hash when the turn ends. Prior bytes are content-addressed and shared within a session; one JSON file per turn describes the touched paths. Capture costs one read and at most one blob write per distinct file, never a walk of the workspace. Limits make a turn explicitly non-undoable while still letting the mutation proceed.

## Table of Contents

- [Use](#use)
- [Turn records](#turn-records)
- [Limits](#limits)
- [Undo requests](#undo-requests)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use

Create one journal with `createChangeJournal({ root })`, where `root` is a private directory under the TraceAgent data home. For each turn, call `begin(sessionId, turn, logicalRoot)`. The returned handle exposes `capture(path, prior)`: pass the prior state as a value or as a reader callback. A reader callback runs only when the path is not recorded yet, so the caller can read the file while this path holds the capture slot. The first capture wins; a repeated or parallel capture returns `recorded: false` and never reads the file again.

At the end of the turn call `seal({ read })`. The reader returns the current state of one journaled path; the journal stores its SHA-256 as `afterHash`. That hash is the conflict detector for a later undo. Sealing is idempotent, and each capture record is published atomically with a temporary file plus rename.

## Turn records

`turns/<n>.json` holds `{ version, sessionId, root, turn, startedAt, sealedAt?, sealed, limits, entries }`. Each entry is `{ path, existedBefore, beforeHash?, mode?, afterHash?, size }`, with `/` separators relative to `root`. Blobs live in `blobs/<sha256>` and are reused when two turns store the same prior content. `list` and `read` return a synthetic record with `limits: ["change-journal-corrupt"]` for a malformed or unreadable turn file instead of throwing. An open (`sealed: false`) turn is never undoable.

An entry may carry `origin: 'shell-comparison'` when a caller detected the path by comparing states around a shell call. This label does not identify the writer; concurrent external changes can appear in the same comparison. Undo treats every change first observed during a shell comparison as `shell-origin-unknown` unless forced: another writer could have changed it during the command, and a new path could have been moved from an excluded or external location.

## Restoration timeline

`restorations/<id>.json` holds `{ version, id, sessionId, root, at, ofTurn, kind, mode, entries }`, one append-only record per undo (`kind: "undo"`) or redo (`kind: "redo"`). `id` is `<kind>-<turn>-<ordinal>`, so recording the same restoration twice — a retry after a crash between the restore and the turn marker — returns the stored record instead of appending a second one. Each entry names the state the undone turn left: `{ path, afterHash }`, with `afterHash: null` when the turn left the path absent. The bytes behind `afterHash` are the ones an undo already stored for its rollback, so a redo re-applies them without a second copy of every changed file.

A turn's `undone` marker may carry `restorationId`, the restoration that consumed it. Both the marker and the restoration are metadata: a turn's captured bytes are never rewritten, so the state before a turn stays readable after its undo. `markRedone` clears the marker, which makes the turn undoable again.


## External change timeline

`createExternalTimeline({ root, maxRecordsPerSession })` keeps `<root>/<session>/external/changes-v1.jsonl`, an append-only JSON-lines file of changes that no file tool made, deleted together with the session by `removeSession`. It never changes a turn record, so undo eligibility is unaffected. Each line is `{ v: 1, at, kind, source, phase, path?, entry?, beforeHash?, afterHash?, size?, hashSkipped?, turn?, tools?, gap?, reconciled? }`; `kind` is `created`, `modified`, `changed` (exists now, earlier state unknown), `deleted`, `type-changed` or `gap`. A batch starts on a fresh line, so a torn line left by a killed process is skipped and counted in `malformed`. At the cap the last slot holds a `timeline-full` gap and later appends are refused. `UndoConflict.external` carries the latest record for a conflicted path.

## Limits

`maxFileBytes` (default 32 MiB), `maxFilesPerTurn` (default 2000), and `maxBytesPerSession` (default 1 GiB) bound the journal. A file above the byte caps, or a turn past its file or session cap, records `change-journal-limit` and leaves the mutation in place. This asymmetry is deliberate: the user already chose to work in a large workspace, so a mutation that cannot be captured must still succeed, but the turn reports that it cannot be restored completely. The journal root consumes up to `maxBytesPerSession` per session; lower the caps or delete `change-journal/<sessionId>` to reclaim space.

## Undo requests

`UndoTurnsRequest` selects a suffix of turns and decides what to do when the workspace no longer matches them:

| Field | Default | Meaning |
|---|---|---|
| `fromTurn` | required | Lowest one-based turn to undo; it and every later recorded turn are undone |
| `paths` | all | Restore only these journal-relative paths; a selection that leaves a restorable path behind does not consume the turns |
| `dryRun` | `false` | Report the plan without writing anything |
| `force` | `false` | Restore over a path the user changed after the turn |
| `partial` | `false` | Restore the paths without conflicts and report the rest, instead of leaving the workspace untouched |
| `allowLimited` | `false` | Select turns whose journal hit a coverage limit, restoring the entries it kept |

`paths` backs per-file review. The planner still classifies every path in the suffix, but applies only the requested ones; the turns are marked undone only when the selection covers every path that still needs a write. An already-restored path is skipped, so a later review can finish the remaining files. A recovery plan records whether finishing it consumes the turns, and older plans without that flag consume them.

`partial` and `allowLimited` answer different questions. `allowLimited` decides whether a limited turn may be selected at all; a turn that could not record its after state is rejected either way. `partial` decides what a conflict costs: without it, any conflicting path leaves the whole workspace untouched and the turns keep their undone marker absent, so the request can be retried; with it, the other paths are restored and the turns are consumed with `mode: 'partial'` and the conflicted paths recorded, so a retry reports `already-undone`.

`UndoTurnsReport` returns `applied` (the restored and removed paths), `conflicts` (each with a reason from this package), `skipped` (paths with nothing to restore), `modeRestored` (always `false`: the filesystem seam exposes no permission change), `dryRun`, and `recovered` when a pending recovery plan ran instead of the request.

## Known Limitations and Deferred Work

- The journal stores prior bytes only for callers that invoke `capture`; shell commands, subprocesses, external MCP servers, and subagent tools do not pass through the filesystem seam and are not captured.
- Only regular files are journaled. Directory creation and recursive removal are outside this format.
- A capture records the prior mode, but a later undo must still respect platform permission rules when it restores it.
- Content addressed blobs are deduplicated per session only; two sessions that touch the same original content store two copies.
- Garbage collection beyond `removeSession` is deferred; abandoned session directories are not aged out automatically.

## Dev Note

No companion is published because the journal's records, recovery plans and restore results are asserted directly by this package's specs against real files.

`normalizeJournalPath` rejects absolute paths, drive letters, empty components, and `..` before a path becomes part of a record. Parsing applies the same rule, so a tampered turn file becomes `change-journal-corrupt` instead of a restore target outside the logical root.
