# Agent Note: Windows replaces held-open files by retrying, and the coverage lane stops racing short timers

Status: implemented

## Problem

The `windows node 24 / coverage` job failed on most runs, each time on a different test, which read as slow tests timing out. The failures fell into three causes:

- `packages/storage/storage-json/src/atomic.ts` published a record with one `rename()` over the target. Windows refuses to replace a file that another handle still has open (a reader, or an antivirus or indexer scan of the fresh file) and reports EPERM, EACCES or EBUSY. The projection cache writes fail-soft, so one refused rename left the record stale for good. `session-projection-cache` tests poll the record file with `readFile` while the write lands, which made this frequent: `writes at session disposal`, `writes a durable checkpoint at turn/end` and the archived-fixture rewrites each failed after a 20 s wait for a write that had already been dropped. `@eddym06/traceagent-atomic-write` already retried these codes; storage-json did not.
- `withFileLock` in `@eddym06/traceagent-atomic-write` treated an EPERM from the exclusive lock create as contention only when `lstat` found the lock. A lock the holder has just removed can stay delete-pending while another handle is open; then `lstat` fails with EPERM too and the EPERM was returned to the writer (`settings-file` concurrency test).
- `stops the SDK request when the adapter idle watchdog expires` in `llm-pi-ai` used a 20 ms idle timeout. The timer starts before the SDK sends the request, so on a cold SDK import or a loaded runner no request was ever sent. The test then waited 1 s for a server-side close, and it only passed on a fast host because the scripted response finished on its own in 800 ms, which the old check could not tell apart from an abort.

## Decision

- `writeAtomic` renames through `renameWithRetry`, which mirrors `atomic-write`'s cadence: on `win32` only, EPERM, EACCES and EBUSY are retried up to 8 times with backoff from 20 ms to 200 ms (about 1.1 s). Any other code, or the same codes on POSIX, is returned at once. `packages/storage/storage-json/tests/atomic.spec.ts` covers each path.
- `isLockContention` also counts an EPERM or EACCES from the follow-up `lstat` as contention, because that is how Windows reports a delete-pending entry. ENOENT and other codes keep the original EPERM.
- The watchdog test warms the SDK with one complete call, then uses a 500 ms idle timeout against a 5 s server gap, and waits for a close before the response finished (`mock-server.ts` now reports `responseAborted`). There is no wall-clock race left in it; the test timeout catches a request that never closes.
- `workspace-preparation.spec.ts` cleanup removes temp trees with `maxRetries`, as other suites do, so a still-closing handle does not turn into ENOTEMPTY.
- The two `browser.spec.ts` tests that launch Chromium twice (a session, `browser_close`, then a new session) get the 60 s timeout the file's other real-Chromium tests use. On the Windows coverage lane they took 24 s and over 30 s against their old 30 s limit; the other tests in that group launch once and took 5 to 10 s.
- `viewer.spec.ts` measures `#add` only after the fixture's late price has appeared. The fixture inserts that paragraph above the form 300 ms after load, which moves the button down; measuring before and clicking after landed the click above the button, and `#msg` stayed empty on the Linux coverage lane.
- `agent-team` `persistence.spec.ts` gives the two waits for the Lead's pending mail to drain the 5 s budget the waits beside them already use. The Lead acknowledges delivery only after the teammate's receipt and its own log entry are both flushed, which can come after the teammate has finished; on the Windows coverage lane that took longer than `vi.waitFor`'s 1 s default.
- `subprocess-e2b` `rejects invalid or absent process-group publication` gives its invalid-id and unsafe-id handles a 1 s grace instead of the shared 5 ms default. Their fake group is live on the first liveness probe and gone from the next one, a 20 ms poll later, so with 5 ms the rollback proves quiescence only when the first probe returns in under 5 ms. On the Windows coverage lane it did not, and the rejection became "rollback did not reach quiescence". A 10 ms busy-wait in the fake's probe reproduces that locally; with the 1 s grace the test still finishes after one poll.
- `session-snapshot` `harness.spec.ts` runs the `waitForInboxMessage` and `waitForGoalPhase` timeout tests through the file's existing `isolateDiagnosticTimeout`, as the subagent and post-turn-end timeout tests already do. Those 20 ms waits harvest session logs asynchronously; when the first harvest outlasts 20 ms, `vi.waitFor` rejects with its generic "Timed out in waitFor!" before the harness names what is missing. That happened on the Windows coverage lane of #27, and a 60 ms delay on the harvest's `readdir` reproduces it locally.
- `session-checkpoint-policy` `restoration-invariants.spec.ts` gives "aborts a redo whose path changed shape between planning and writing" a 20 s timeout. It journals a turn, undoes it and starts a redo. On Windows runners it took 348 ms to 2.8 s, and once 6.5 s against the 5 s default, during a window when the rest of that file ran about 3x slower too. It finished on its own each time, so this is runner I/O time, not a hang.
- The storage-json retry is a deliberate copy of `atomic-write`'s, because storage-json does not depend on that package; it sits between `jscpd:ignore` markers so the duplication gate accepts it.

## Alternatives considered

**Raise the test timeouts again.** Rejected: the projection-cache waits had already been raised to 20 s; a refused rename never retries, so no timeout can pass.

**Stop the tests from reading the record while it is written.** Rejected as the only fix: it would hide a production failure, since antivirus and indexers open fresh files on Windows the same way.

**Retry the transient codes on every platform.** Rejected: on POSIX they are real permission errors, and a second of retries would only delay the report.

**Make storage-json depend on `@eddym06/traceagent-atomic-write`.** Rejected for this fix: storage-json fsyncs the temp file and the parent directory, which `writeFileAtomic` does not, so sharing would mean changing that package's contract.

## Consequences

A storage-json write on Windows can take up to about 1.1 s longer before it reports a permanently held file, and a writer lock contender can wait out a delete-pending lock instead of failing. A real EPERM from a denied directory still surfaces at once. The watchdog test now fails if the idle watchdog stops closing the SDK request, which the old version did not detect.
