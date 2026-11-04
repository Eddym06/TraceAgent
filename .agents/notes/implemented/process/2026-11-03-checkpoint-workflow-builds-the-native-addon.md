# Agent Note: The checkpoint workflow builds the native addon

Status: implemented

## Problem

`checkpoint-cross-platform` has never passed. Every job in it failed, and the failing assertions pointed at persistence: a resumed session read back an empty history, and one spec surfaced the cause — `Cannot find module .../native/system/packages/linux-x64/bin/glibc/system.node`.

The workflow installed, ran `build:lib`, and then ran the tests. `build:lib` compiles TypeScript; it does not build `native/system`. JSONL session persistence takes its write lock through that addon, so without it the durable write never lands, the resume finds nothing, and every assertion that reads a resumed session fails.

## Decision

The workflow runs `pnpm run build:native-system` after installing and before the tests.

## Alternatives considered

**Build the whole tree with `pnpm run build`.** Rejected: that adds the client and web builds this job does not need, and `ci-snapshot` already owns the "complete build then test" shape.

**Let the addon fail loudly instead of degrading to no persistence.** Rejected here: the persistence layer's fallback is a separate behavior, and the job's first need is to test what it claims to test.

## Consequences

A fresh POSIX clone reproduces the failure without the step and passes all 149 test files with it. Any future workflow that runs these suites must build the addon first; `coverageGates` in `scripts/run-gates.ts` already declares that dependency for the main CI coverage run.
