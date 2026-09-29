---
description: "Native recovery guard for multi-file agent operations: bounded file snapshots and non-destructive Git workspace observations."
kind: "package-reference"
---

# @eddym06/traceagent-execution-safety

English | [中文](README.zh.md)

## Summary

This package mounts `ctx.executionSafety` in the base bundle. It gives multi-file tools an in-memory transaction that restores regular files atomically, removes files created after the snapshot, rejects paths outside the configured workspace, and releases committed transactions without rollback. Git checkpoints are read-only observations obtained through `ctx.subprocess`; they never reset, stash, commit, or overwrite user changes.

## Table of Contents

- [Use](#use)
- [Ownership and limits](#ownership-and-limits)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use"></a>
## Use

The base bundle mounts the service automatically. A multi-file consumer captures its targets before applying changes:

```ts ignore-check
const transaction = await ctx.executionSafety.begin(paths)
try {
  await applyChanges()
  transaction.commit()
} catch (error) {
  await transaction.rollback()
  throw error
}
```

Use `checkpoint()` or `observeGit()` to capture status and a binary-safe diff before a complex operation. Git must be available in the execution world; a directory without a Git repository returns `available: false`.

## Ownership and limits

The transaction owns only the files listed at `begin()`. It follows no symlink, accepts only regular files or absent targets, and does not recursively snapshot directories. The service delegates process creation to `ctx.subprocess`, so environment scrubbing, output limits, cancellation, process containment, and teardown remain owned by the subprocess seam.

The service is a recovery primitive, not a permission policy. Filesystem sandbox and approval services still authorize mutations.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the mutating tools whose transactions it owns: their result text carries a rollback failure, and this service renders nothing itself.

#### KV Cache effect

Append-only; it contributes no request prefix, so a rollback failure appears in the tool-result position without invalidating earlier KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Snapshots live in memory for the process lifetime** — a transaction that is neither committed nor rolled back is reported through `abandonedAfterMs`; it does not survive a restart or restore anything after one.
- **Only the targets named at `begin()` are restored** — the transaction does not recursively snapshot a directory, follow a symlink, or recover a file a tool created without naming it.
- **Git checkpoints are observations, not recovery** — a checkpoint reports status and a binary-safe diff; the service never resets, stashes, commits, or overwrites user changes.
- **Limits reject before any byte is read** — `maxFiles`, `maxFileBytes`, and `maxTotalBytes` fail an oversized target outright rather than snapshotting part of it.

-----

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. A transaction is a value its caller holds and ends; the service keeps no registry, and two callers cannot observe the same transaction, so there is no cross-owner relationship a companion could check.

- `begin()` captures through `ctx.fs` rather than Node's filesystem APIs, so a snapshot always describes the execution world the operation edits.
- `commit()` returns a boolean that is true only for the committing call; `rollback()` is memoized, so a repeated rollback reports the first outcome instead of restoring twice.
- Limits reject an oversized target before any byte is read, and `abandonedAfterMs` reports a transaction whose consumer never committed or rolled back.
- `tests/execution-safety.spec.ts` mounts the local filesystem and subprocess providers and covers commit, rollback, limits, and Git observation.
