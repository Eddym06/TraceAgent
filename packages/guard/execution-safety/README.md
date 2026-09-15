---
description: "Native recovery guard for multi-file agent operations: bounded file snapshots and non-destructive Git workspace observations."
kind: "package-reference"
---

# @deepseek-ai/dsh-execution-safety

English | [中文](README.zh.md)

## Summary

This package mounts `ctx.executionSafety` in the base bundle. It gives multi-file tools an in-memory transaction that restores regular files atomically, removes files created after the snapshot, rejects paths outside the configured workspace, and releases committed transactions without rollback. Git checkpoints are read-only observations obtained through `ctx.subprocess`; they never reset, stash, commit, or overwrite user changes.

## Table of Contents

- [Use](#use)
- [Ownership and limits](#ownership-and-limits)
- [Dev Note](#dev-note)

-----

<a id="use"></a>
## Use

The base bundle mounts the service automatically. A multi-file consumer captures its targets before applying changes:

```ts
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

<a id="dev-note"></a>
## Dev Note

- `begin()` captures through `ctx.fs` rather than Node's filesystem APIs, so a snapshot always describes the execution world the operation edits.
- `commit()` returns a boolean that is true only for the committing call; `rollback()` is memoized, so a repeated rollback reports the first outcome instead of restoring twice.
- Limits reject an oversized target before any byte is read, and `abandonedAfterMs` reports a transaction whose consumer never committed or rolled back.
- `tests/execution-safety.spec.ts` mounts the local filesystem and subprocess providers and covers commit, rollback, limits, and Git observation.
