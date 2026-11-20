# Agent Note: Closed Turn verification summary

Status: implemented

## Problem

A closed Turn's process row (`Worked 12 min · edited 4 files`) did not say whether any test, lint, type-check, or build command ran or passed, making unverified edits indistinguishable from checked ones.

## Decision

`packages/client/ui-chat/src/client/chat/verification.ts` exports `summarizeVerification`, which classifies a Turn's `ActivityItem` list into `passed`, `failed`, `unverified`, or `none`. Finished `command` items whose command line matches `CHECK_COMMAND` (`vitest`, `jest`, `pytest`, `mocha`, `playwright test`, `tsc`, `eslint`, `oxlint`, `ruff`, `mypy`, and `test`/`lint`/`build`/`typecheck`/`check`/`vet` subcommands of `npm`/`pnpm`/`yarn`/`bun`/`cargo`/`go`/`dotnet`) determine `passed` or `failed` by the last finished check; running or pending checks are ignored. When no check finished, any `edit` or `create` item yields `unverified`; read-only Turns yield `none`. `TurnProcessNodeView.tsx` appends the localized `verificationText` (`checks passed ✓`, `check failed ✗`, or `unverified` in EN and ES) to closed Turn labels while keeping the pill's neutral color rather than painting green without a session-event guarantee.

## Alternatives considered

**Style passing Turns green on the pill.** Rejected: command-line matching is an inference rather than an explicit verification session event, so coloring the pill green would overstate certainty.

**Defer verification display until a dedicated session event exists.** Rejected: command names and exit statuses are already present in the client log, and explicitly showing `unverified` when edits lack checks is useful immediately.

## Consequences

Closed Turns with file edits clearly show `unverified` unless a recognized check command finishes, and failing checks surface directly on the collapsed Turn row; custom check commands outside `CHECK_COMMAND` continue to report `unverified`.
