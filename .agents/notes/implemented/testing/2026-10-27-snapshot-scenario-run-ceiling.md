# Agent Note: A scenario run ceiling that outlives nothing

Status: implemented

## Problem

The snapshot corpus runs every scenario against a real subprocess. `runScenario` awaited that run with no ceiling of its own: the failure-safe teardown — including `close('SIGKILL')` — sits after the await, so it runs only once the run settles. A scenario whose wait never settles therefore kept its child alive indefinitely, long after vitest expired the test at `testTimeout: 120_000`.

The `--profile sdk` scenarios showed the cost: a run of `scripts/session-snapshot-corpus.corpus.ts` left one `apps/cli/lib/bin.js` child every two to three minutes, six alive at once, none of them exiting on their own. Replay of the corpus could not finish, and each attempt left the machine dirtier than the last.

`LaunchedAcpTestAgent.close()` already walks stdin-EOF → `SIGTERM` → `SIGKILL` and rejects only after the child reports an exit edge, so the missing piece was not termination but a deadline that reaches it.

## Decision

`runScenario` bounds the whole run at `runTimeoutMs`, defaulting to `DEFAULT_RUN_TIMEOUT_MS` (110 s, below the 120 s test timeout).

The deadline races the run and resolves with a rejected outcome carrying `snapshot-harness: scenario exceeded <n> ms and was stopped` rather than throwing past the teardown. Resolution — not rejection — is the point: the existing failure-safe teardown then runs, kills the child through `close('SIGKILL')`, removes the generated directories, and reports the ceiling failure beside any teardown failure in the `AggregateError` it already builds.

`runTimeoutMs` is a validated option, so a scenario on a slow host can widen its own budget without changing the default for the corpus.

## Alternatives considered

**Killing the child from inside the deadline.** Rejected: it duplicates an ownership rule the teardown already implements, and leaves the two paths free to disagree about what a completed kill is.

**Rejecting the run promise at the deadline without an outcome object.** Rejected: an exception raised at the `await` skips the teardown entirely, so the child that the deadline exists to stop would survive it.

**Relying on `testTimeout` alone.** Rejected: expiring the test neither stops the run nor reaches the teardown, which is how the children survived in the first place.

**An unref'd timer.** Rejected: an unref'd timer cannot fire when nothing else holds the loop open, which is exactly the state a hung scenario produces.

## Consequences

A scenario that hangs now fails in about 110 s with a named error and leaves no process behind, so a corpus replay reports the real verdict instead of accumulating orphans.

The default is a fixed deployment choice rather than a per-machine one: hosts that legitimately need longer set it on the scenario, and the corpus keeps one number that matches the vitest budget it runs under.

Coverage stays at 100% for `packages/test-support/session-snapshot/src/harness.ts`, and `runScenario` keeps a single exit path for both failure modes.
