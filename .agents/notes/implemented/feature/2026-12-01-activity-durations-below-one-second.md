# Agent Note: Every activity-row duration is visible, below one second too

Status: implemented

## Problem

`ActivityGroupHeader` rendered a step's elapsed time only from `SHOW_TIME_FROM_MS = 1000`, so a group that finished in 400 ms showed nothing at all. Fast steps then look costless and a run made of many quick tool calls reads as if it took no time, which is exactly what an audit of the activity timeline reported.

`ToolRow` carries no elapsed figure and no threshold, so no equivalent change applies there.

## Decision

`formatActivityDuration(ms, t)` in [`message-chrome.ts`](../../../../packages/client/ui-chat/src/client/chat/message-chrome.ts) renders every duration: below one second it uses the `duration.milliseconds` dictionary entry, and from one second it keeps the existing `duration.seconds` figure with `formatLatencySeconds`, so the seconds path is unchanged. Both templates live in the Chat locale dictionary, so English reads `420ms` and Spanish `420 ms`; no unit is hardcoded in the template.

`SHOW_TIME_FROM_MS` is deleted rather than turned into a `Config` field: no deployment varies the choice, and the audit's requirement is that every duration is shown.

## Consequences

- Every activity group now carries a duration, including `0ms` for a step recorded with equal boundaries.
- The row's accessible name gained that figure, so the Web ARIA snapshots that render fast groups can move; fixtures are updated rather than the normalizer widened.
- The millisecond branch rounds, so 999.6 ms reads as the seconds figure instead of `1000ms`.

## Alternatives considered

- **Keep the threshold as a validated `Config` field.** Rejected: a deployment-varying choice has to exist to justify configurability, and no deployment wants sub-second steps hidden again.
- **Render `0.4s` below one second.** Rejected: the audit asked for milliseconds, and a one-decimal seconds figure loses the distinction between two quick steps.
- **Normalize the new figure in the Web snapshot normalizer.** Rejected: that would hide the behavior this change adds; the fixtures state what the UI prints.
- **Extend the same treatment to turn and tool totals.** Deferred: `formatRunDuration` and the usage panel report whole seconds for whole-turn figures, which are not what this change was about, and changing them alters every turn tail.
