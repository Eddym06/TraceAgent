# Agent Note: Checkpoint capture cost and its gate

Status: implemented

## Problem

Undo and Keep/Undo run on the checkpoint store (`workspace-checkpoint-store`), which captures the workspace at every turn start. On a large workspace that capture is on the path to the first model request.

Measured on a synthetic workspace (4 KB files, Windows, one flat directory): an unchanged capture took 0.5 s at 10 000 files and 6.0 s at 40 000, which is 12 times the time for 4 times the files. A CPU profile put 9.4 of 13 s in `createBoundedLimiter.run`: a scan queues one task per directory entry at once, and the limiter took the next waiter with `Array.prototype.shift()`, which copies the rest of a long array each time.

Separately, `captureVerifiedRoot` listed and stat'ed the whole tree a second time to prove the tree did not change during the scan.

## Decision

**Limiter.** `createBoundedLimiter` keeps its waiters in a linked list, so taking the next one costs constant time. An unchanged capture of 40 000 files went from about 6.0 s to 1.3 s.

**Verification.** `verifyScan` replaces the second tree listing. It re-examines every recorded entry by path (`lstat`, `readlink`), compares each directory's modification time recorded during the scan (a directory's time changes when an entry is added or removed), and reads again only the files the scan read, comparing their hashes. A directory modified within 2 s of the scan start (`RACY_WINDOW_MS`) is listed and compared by name, because a coarse clock could hide a change behind an equal time. The previous full second pass remains for scans that carry no directory times (injected scans in tests). This removed about 20 % of an unchanged capture (355 → 295 ms at 10 000 files, about 1.9 → 1.4 s at 40 000); the per-file `lstat` is now the floor.

**Git safety copies.** `backupMinutes` defaults to 0 and the history view excludes `refs/traceagent/*`, because the checkpoint store, not Git, is the undo authority. Existing refs are untouched; the copies stay available when enabled.

**Gate.** `benchmarks/workspace-checkpoint` captures a fixed workspace of 10 000 and of 40 000 files in fresh children and enforces two dimensionless ratios, which hold across machines: growth of an unchanged capture for 4 times the files (budget 6; linear is 4, measured 3.8) and unchanged capture divided by first capture (budget 0.15; measured about 0.06). Absolute times are reported, not enforced.

## Known exclusions

- The gate does not detect the limiter regression: with the old `shift()` limiter restored it still passed (growth 4.0, 40 000 files unchanged in 2.0 s). The 6.0 s figure came from an earlier ad hoc workspace whose shape this synthetic one does not reproduce. The limiter is guarded by `tests/io-limiter.spec.ts`, which fails on `shift()`.

- The worker times `store.capture` end to end, including manifest writes and the hash index; it does not separate scan, verification and persistence.
- One filesystem (NTFS, local disk) and one file size. Many small files, network disks and a cold operating-system cache are not covered.
- Memory is reported (peak RSS), not budgeted; `captureMapped` still holds the bytes of every file it read until they are persisted.
- Open: the per-capture JSON work (manifest parse and hash, hash-index rewrite, `retained.json`) is still proportional to the file count; an incremental directory tree is the next step.

## Consequences

An unchanged capture of a 40 000-file workspace takes about 1.3 s instead of 6.0 s, and verification no longer lists the whole tree a second time. The benchmark gate makes a future growth regression visible in CI without depending on absolute machine speed. Git safety copies start disabled, so a host that wants them sets `backupMinutes` explicitly, and the checkpoint store remains the undo authority.

## Alternatives considered

**Racy-timestamp verification only (re-stat just recent entries).** Rejected: a file changed after the scan's `lstat` of it keeps an old recorded time and would pass unchecked; verification must re-examine every entry or know the change set.

**A native walker.** Deferred until the remaining cost is measured after the incremental tree.
