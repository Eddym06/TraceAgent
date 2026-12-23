# Agent Note: the web browser lane repeats a failed file once

Status: implemented

## Problem

The [required web browser gate](2026-07-30-web-browser-snapshot-ci-gate.md) runs 96 browser files on a four-core hosted runner. Ten of eleven pull request runs reviewed on 22 and 23 December 2026 failed there. The first failures had causes in the product or in outdated scenarios; the last three runs failed in different files each time: `approval-composer`, `feedback-release`, `subagent-conversation`, `workflow-run`, `present-svg`. A 27 minute run had to start again for a failure that no change had caused.

## Decision

`scripts/run-web-snapshots.ts` reads Vitest's JSON report after each step and runs the failed files once more, one at a time. The lane fails when a file fails twice. A file that recovers prints a GitHub warning with its name, so an intermittent scenario stays visible. The owner approved this exception to the rule against retries in deterministic tests; it covers this lane alone.

A run that fails without naming a file, such as a crash or an unhandled error, is not repeated.

## Alternatives considered

**Vitest's `--retry`.** Rejected: most scenarios share one server and one page across the cases of a file, so repeating a case starts from the state its failure left behind. A new run of the file starts a new server.

**Repeat the whole job.** Rejected: it repeats the build and every other gate, about 22 minutes, for one file.

**Leave the failures to be fixed one by one.** Rejected as the only measure: the causes are still fixed when they are found, but every pull request waited on the next one.

## Consequences

A real regression costs one more run of the affected files. A scenario that fails at random in one run of ten blocks about one merge in a hundred; its warning is the signal to repair or remove it.
