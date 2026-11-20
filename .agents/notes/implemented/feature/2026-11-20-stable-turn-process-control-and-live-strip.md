# Agent Note: Stable Turn process control with trailing live activity strip

Status: implemented

## Problem

In Compact mode, `presentationPosition` (`chat-snapshot-builder.ts`) parked the running Turn's `turn-process` pill at `Number.MAX_SAFE_INTEGER` at the end of the stream and moved it back under the user's message when the Turn closed. Every completed Turn therefore jumped rows under the reader's eyes, a cost noted in the [live process rows Agent Note](2026-11-04-live-process-rows-and-liquid-glass.md).

## Decision

`packages/client/ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts` removes the running-Turn special case from `presentationPosition` so the `turn-process` control keeps its chronological position directly under the opening user message from start to finish. To keep live progress visible at the end of streaming output, `ChatView.tsx` renders `LiveActivityStatus` (`packages/client/ui-chat/src/client/chat/LiveActivityStatus.tsx`) at the foot of the transcript while the Turn is live, showing a status dot, the current `liveText`, and elapsed time after 15 s (`LIVE_CLOCK_FROM_MS`, sharing `useTurnElapsedMs`). The strip sets `aria-live="off"` so per-tool transitions do not spam screen readers, and unmounts when the Turn closes.

## Alternatives considered

**Leave the `turn-process` pill permanently at the foot of the Turn.** Rejected: in Compact mode, closed Turns place their summary control directly beneath the user prompt so the answer follows cleanly.

**Omit any live indicator at the foot of the stream.** Rejected: during long responses the top pill scrolls above the viewport, leaving no visible status near the incoming text.

## Consequences

Closing a Turn keeps the `turn-process` DOM button and every surrounding row in place and removes only `[data-live-activity]`, eliminating the close-time layout jump; this supersedes the `Number.MAX_SAFE_INTEGER` live-pill placement in [the live process rows Agent Note](2026-11-04-live-process-rows-and-liquid-glass.md).
