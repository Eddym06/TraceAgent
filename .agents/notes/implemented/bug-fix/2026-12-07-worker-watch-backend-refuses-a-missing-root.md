# Agent Note: The worker watch backend refuses a missing root on every platform

Status: implemented

## Problem

`WatchBackend.start` documents that it throws when the directory cannot be watched, and `createWorkerWatchBackend` relies on the watcher itself to refuse: the worker wraps `fs.watch(root, { recursive: true })` in a `try` and posts `ready` only after it returns, posting `failed` from the `catch`. On macOS and Windows that call throws `ENOENT` for a root that does not exist, so the handshake rejects.

On Linux, Node 24's recursive `fs.watch` returns a watcher for a path that does not exist; it never throws. The worker therefore posted `ready`, `start()` resolved with a live handle, and the fault stayed invisible until the handle was used. `external-watch-faults.spec.ts` caught it — `refuses a directory that does not exist` failed with "promise resolved { alive: true } instead of rejecting" — but only in a Linux lane, because `vitest.config.ts` excludes the bash- and process-bound suites on Windows, so the Windows checkout never ran it.

## Decision

The worker verifies the root before creating the watcher:

```js
if (!fs.statSync(root).isDirectory()) throw new Error('watch root is not a directory: ' + root)
```

The check sits inside the existing `try`, so a missing root, an unreadable root, and a root that is a file all post `failed` and make `start()` reject with the documented error, on every platform. The contract in `WatchBackend.start` is unchanged; it is now the worker that holds it rather than a platform-specific side effect of `fs.watch`.

## Consequences

- Linux, macOS and Windows agree: a root that cannot be watched rejects `start()` instead of yielding a handle that reports nothing.
- A root that is a regular file is refused everywhere. Before, the outcome depended on what each platform's `fs.watch` did with a non-directory path.
- The check reads the root once per start, so a root removed between the check and the watcher creation still fails — from `fs.watch` on the platforms that throw, and as a silent watcher on Linux. Closing that window needs the events themselves, not a second stat.
- The other failures in `session-checkpoint-policy` are unaffected: they wait on event timelines rather than on the readiness handshake.

## Alternatives considered

- **Leaving the refusal to `fs.watch`.** Rejected: that is the defect. The behavior differed by platform, and the difference only showed up in a lane Windows does not run.
- **Checking the root on the main thread before spawning the worker.** Rejected: it puts the rule in the caller while the watcher lives in the worker, and it would race with a root removed between the check and the spawn.
- **Treating a resolved handle with a dead watch as acceptable.** Rejected: it contradicts the documented rejection and moves the failure to the first flush, where the cause is no longer visible.
- **Skipping the fault on Linux.** Rejected: the capability is cross-platform, and a Linux caller would still get a handle for a directory it never had.
