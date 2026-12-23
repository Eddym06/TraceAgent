# Agent Note: a unit test may take thirty seconds

Status: implemented

## Problem

On 23 December 2026 three pull request runs failed because one unrelated unit test passed Vitest's 5 s default: `io-limiter` on Windows, and `continuation` in the `verify` job. The same tests take about 0.3 s on a loaded developer machine. In the `verify` log the tests before and after the failed one also took ten times longer than usual, so the runner had paused, not the code.

## Decision

`vitest.config.ts` gives every unit test and hook 30 s. A file that needs more still sets its own budget.

## Alternatives considered

**Raise the budget file by file.** Rejected: the pause hits a different file each time, and each hit costs a full run of about 27 minutes.

**Repeat failed unit tests, as the browser lane does.** Rejected: a unit test that fails at random usually hides a race, and a repeat would hide it.

## Consequences

A test that hangs is reported after 30 s instead of 5 s. Slow tests are not flagged by the limit any more; Vitest still prints the ones over 300 ms.
