# Agent Note: a writer lock whose pending delete finishes first is retried

Status: implemented

## Problem

On Windows a contender's exclusive create can fail with `EPERM` while the holder's lock file is being deleted. `withFileLock` then calls `lstat` to tell contention from a permission failure. When the delete finished between the two calls, `lstat` reported `ENOENT` and the contender failed with `EPERM`, although the lock was free. A second TraceAgent process starting at that moment could not write its profile. The `windows node 24 / coverage` lane showed it in `healProfilesModuleFallback`.

## Decision

`withFileLock` retries the create up to three times in a row when `lstat` finds nothing, with the existing backoff. A directory that refuses new files fails every attempt, so its `EPERM` still reaches the caller.

## Alternatives considered

**Retry until the lock deadline.** Rejected: an unwritable directory would report its permission failure two seconds late, or later with a longer `waitMs`.

**Retry only in the test.** Rejected: the same interleaving fails a running application.

## Consequences

An unrelated `EPERM` arrives about 140 ms later than before.
