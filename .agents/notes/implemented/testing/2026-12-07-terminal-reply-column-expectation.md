# Agent Note: Terminal reply expectations match the emulator's one-based column

Status: implemented

## Problem

`packages/terminal/terminal-bash/tests/session.spec.ts` failed four of its fifty-one cases on every Linux run: the spec expected the session to answer a cursor-position request (`ESC[6n`) with `ESC[1;6R`, while the session writes `ESC[1;5R`. The suite is excluded on Windows by `vitest.config.ts`, whose `windowsUnsupportedPackages` names `packages/terminal/terminal-bash`, so the failure appeared only in CI and in a Linux lane; a Windows checkout stayed green because it never runs the file.

The fixture writes `ESC]133;D;0 BEL` and then the four-character prompt `ta> ` before asking for the position. A terminal that has written four columns from column 1 sits on column 5, because a cursor-position report counts rows and columns from 1. The expectations encoded column 6, one past the prompt the same file emits. `@xterm/headless` 6.0.0 answers 5 to that input when driven on its own, so the session forwards the truthful reply and the expectation was stale.

Two of the eight sites are not assertions but write gates, `if (data === '\x1b[1;6R') await responseGate.promise`. Nothing the session writes can equal a literal that is one column too high, so neither gate ever held; one case therefore observed the caller's `caller input\r` write before the gate resolved and reported an extra element instead of a column mismatch.

## Decision

Every `\x1b[1;6R` literal in `session.spec.ts` is `\x1b[1;5R`: the eight sites in the readiness, drain, send-ownership, and pre-write-inspection cases. A repository-wide search finds the stale literal nowhere else. `LocalPtySession` is unchanged — it does not compute the column, it forwards `emulator.onData()` to the PTY — so the emulator remains the single authority for reply text and the expectations now agree with it.

`pnpm exec vitest run packages/terminal/terminal-bash/tests/session.spec.ts` passes 51 of 51 in a Linux lane (Ubuntu 24.04 under WSL, Node 24.21, pnpm 11.7).

## Alternatives considered

- **Widening the fixture's prompt to five characters.** Rejected: it would change what the file says the prompt and MOTD are, which other cases assert as `ta> `, to preserve a wrong column in the case being fixed.
- **Composing the reply inside `LocalPtySession`.** Rejected: the emulator already answers the request, and a second cursor model could disagree with the screen it renders.
- **Loosening the assertion to containment or a pattern.** Rejected: a looser match hides which column is correct, and the column is the observable these cases exist to pin.
- **Correcting only the assertions and leaving the two gates.** Rejected: each gate compares against the write it is meant to hold, so a wrong literal there changes control flow rather than a message.
- **Leaving the file red until the emulator version moves.** Rejected: the emulator is correct, so waiting would keep the Linux lane red for a defect this repository owns.

## Consequences

- The file is green in the Linux lane; the other failing files there are unrelated and remain.
- The expectation now encodes the emulator's column accounting, so a future `@xterm/headless` change to cursor-position reports surfaces here as a failure, which is the intended signal for this file.
- Windows still does not run this suite by configuration, so the file remains a Linux and macOS signal only; this fix changes no platform coverage.
- Two of the eight sites drive control flow, so the file now depends on the exact reply bytes rather than only on an assertion message.
