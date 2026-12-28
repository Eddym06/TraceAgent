# Agent Note: A review subagent, and a finish gate that reads check results

Status: implemented

## Problem

The finish gate counted a check as soon as its command ran. A failing test, a test piped through another program, and a test still running in the background all let the turn end as verified. Looking at a page did not count, so a checked web page drew a reminder. Files changed by a subagent were nobody's to verify. Nothing gave finished work a second opinion, and reviewing in the lead agent's own context fills it with the files under review.

## Decision

- `verify-before-finish` keeps, per user turn, the paths no check has covered and the checks whose last run failed. A failed check draws its own reminder, with its own count, so a model that first runs the missing check and then ignores its failure is still told. The gate stays advisory: a failure may predate the change, and the model can say so.
- Checks are compared by command text. A pass settles the same command and narrower runs that start with it.
- When a command contains a pipe, a semicolon or a new line, its exit code may belong to another program. Only then does the output decide, through configurable failure lines of common tools. Reading the output of every command would misjudge a passing run that prints such a line.
- A background check is read from the job registry when the turn ends. The gate waits silently while it runs, because its completion notice starts another turn.
- A look at a local page verifies markup, styles and browser scripts. Server code and plain `.ts` files keep needing a check, since a page does not show them and a TypeScript project has one.
- When a subagent goes idle its changes move to the parent's record as unverified, even if it checked them: the lead answers for the result.
- `subagent_review` is another instance of the delegation tool with a reviewer persona. `defaultAccess: read-only` makes the sandbox, not the prompt, keep it from changing files. The lead gives it write access in the call or later through `agent_access`, after reading its findings.
- The persona tells the lead when to ask for a review, and the gate offers one after a change of at least `reviewAfterFiles` files (4 in the shipped presets, off by default). It is an offer because a review costs a model run that a mechanical change does not need.

## Alternatives considered

- **Refusing to end a turn while a check fails.** Rejected: a failure outside the task would trap the agent, and it could spend credits without limit.
- **Starting the reviewer automatically.** Rejected: only the model knows what was asked and whether the work is complete, and the reviewer needs that in its brief.
- **A separate review package.** Rejected: the delegation tool lacked only a default access and a purpose line.
- **Trusting the subagent's own check.** Rejected: the user asked that the lead verify what a subagent fixed.

## Consequences

A failure settled through a different command draws one extra step. A reviewer in read-only mode cannot run a test that writes files; it reports that, and the lead can widen its access. The recorded web prompts under `snapshots/web` need a refresh on a POSIX host.
