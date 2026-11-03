# Agent Note: Checkpoint-backed three-way workspace merge

Status: implemented

## Problem

A child session works on a branch view while its parent workspace may have changed since the checkpoint they share. Landing the branch needs a three-way comparison of base, destination and incoming state, and any conflict needs a human decision before a file is overwritten.

## Decision

`@eddym06/traceagent-workspace-merge` compares retained base, destination, and incoming manifests by path. It automatically applies one-sided edits and independent line edits, while reporting overlapping text edits, incompatible entry kinds, delete-versus-edit, different double additions, and binary double edits as conflicts. The source manifests and both physical views remain available for review. Text inputs are bounded to 1 MiB and 4,000 lines for the line-diff algorithm.

`apply()` rejects unresolved conflicts and altered plans. It captures the destination immediately before applying; if its entries differ from the reviewed manifest, it returns a refreshed plan in `MergeStaleDestinationError`. It copies the destination into a private temporary directory, applies the planned changes there, captures that staging directory under the destination root identity, and calls the checkpoint store's journaled `restore()` with the reviewed destination manifest as its expected generation. A late external write returns another refreshed plan. An injected error after the restore writes its candidate verified that the existing rollback journal restores the destination.

The checkpoint store gained `blob(hash)` and `captureMapped({ sourceRoot, manifestRoot })` for this workflow. Both validate and retain content through the same blob and manifest machinery as normal capture. The staging copy excludes version-control metadata and dependency directories, so merge explicitly rejects checkpoints that opted into capturing `node_modules`.

## Consequences

A branch can be landed without Git and without overwriting a destination that moved on: the plan is revalidated against a fresh capture, and a late external write returns a refreshed plan instead of a partial result. Conflict text reaches the disk only through explicit approval, and the destination keeps a journaled rollback path if applying fails.

## Alternatives considered

**Apply incoming files wholesale.** Rejected: it would silently discard destination edits the branch never saw.

**Resolve conflicts automatically with a model.** Rejected: a proposal is only a suggestion; overwriting a file needs the user's explicit approval for that conflict.

## Verification

- 17 merge tests passed: independent files, clean text merge, overlap, binary changes, both-sided additions, delete-versus-edit, kind changes, stale plans, late write conflicts, path safety, and post-write rollback.
- Merge package coverage: 215/215 statements, 158/158 branches, 29/29 functions, 180/180 lines (100%).
- Checkpoint store plus merge tests: 73 passed; store coverage 286/286 statements, 106/106 branches, 58/58 functions, 227/227 lines (100%).
- TypeScript project build, package `oxlint`, and lockfile parse passed.

## Measurement

`node --import tsx scripts/benchmark-workspace-merge.mjs` on Windows/Node v24.21.0, 500 files of 1 KiB each, destination and incoming each editing one different file:

- `plan()`: 163.70 ms.
- `apply()`: 2,639.37 ms.
- One automatic application, zero conflicts.

## Next phase

Fase 6 covers conflict-assistance approval, storage usage and cleanup, local performance telemetry, crash probes, and cross-platform CI. The merge package exposes conflict entries and versions for that UI workflow; it never silently resolves one.
