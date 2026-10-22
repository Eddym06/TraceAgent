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

Under a confining filesystem, pass the calling session's standing sandbox policy. `standingPolicy(session)` returns the policy the `write`, `edit`, and `delete` tools stamp before any escalation (the session's mode, else the deployment default, rooted at the session workspace or its isolated branch view), or `undefined` when the mounted filesystem does not confine. A tool stamps it on each `ctx.fs` mutation and hands the same value to `begin()`, so the rollback is fenced like the writes:

```ts ignore-check
const sandboxPolicy = await ctx.executionSafety.standingPolicy(exec.agent?.session)
const transaction = await ctx.executionSafety.begin(paths, {
  signal: exec.signal,
  ...sandboxPolicy === undefined ? {} : { sandboxPolicy },
})
```

Use `checkpoint()` or `observeGit()` to capture status and a binary-safe diff before a complex operation. Git must be available in the execution world; a directory without a Git repository returns `available: false`.

## Ownership and limits

The transaction owns only the files listed at `begin()`. It follows no symlink, accepts only regular files or absent targets, and does not recursively snapshot directories. The service delegates process creation to `ctx.subprocess`, so environment scrubbing, output limits, cancellation, process containment, and teardown remain owned by the subprocess seam.

The service is a recovery primitive, not a permission policy. Filesystem sandbox and approval services still authorize mutations, and the rollback writes and removals are mutations too: they run under the `sandboxPolicy` given to `begin()`. A transaction opened without one restores under the deployment default policy, which a confining filesystem denies for any workspace outside the deployment root; the rollback then reports those files in `failures`.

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
- `standingPolicy()` repeats the resolution of `tool-fs`'s `FsSandboxController.resolvePolicy` without its escalation fields; `tool-fs` still resolves its own copy because `executionSafety` is optional there.
- `tests/sandbox.spec.ts` mounts the real sandbox filesystem and policy service and covers the standing policy and the fenced rollback.
- `tests/execution-safety.spec.ts` mounts the local filesystem and subprocess providers and covers commit, rollback, limits, and Git observation.
