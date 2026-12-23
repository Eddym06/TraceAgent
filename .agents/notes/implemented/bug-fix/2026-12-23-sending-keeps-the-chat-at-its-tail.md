# Agent Note: sending a message keeps the chat at its tail

Status: implemented

## Problem

After a conversation was reopened, the first message sent often left the chat stopped where it was: the reply and the message itself arrived below the visible area, with the "Back to bottom" button showing. Two causes appeared in traces of the desktop app.

The composer shrinks and grows back while a message leaves it. Within one frame the browser clamps the scroll position a few pixels short of the floor, and the scroll event that follows no longer matches either the last written position or the floor, so `ChatView` kept it as a possible reader move until its 500 ms sample. A pending sample also postponed the rule that own words always scroll into view. By the time the sample ran, the reply had grown the chat, so the few pixels looked like a reader far from the bottom, and the newest row was no longer the user's.

Rows above the tail animate when a turn starts. Browser scroll anchoring moved the scroll position with them, a few pixels per frame, and each step also looked like a reader move.

## Decision

Own words no longer wait for a pending sample: they scroll to the bottom at once and discard it. While the view follows its tail, the chat column carries `data-following`, which turns browser scroll anchoring off. When the reader has scrolled away the attribute is gone, so anchoring still holds their place while rows above change size.

The sample timer is cleared even when its sample was discarded; it used to stay set, and later moves would have waited for `scrollend` alone.

## Alternatives considered

**Ignore moves of a few pixels.** Rejected: slow trackpad gestures arrive as such moves, and `ChatView` lets them accumulate on purpose.

**Turn scroll anchoring off always.** Rejected: a reader in the middle of the history needs it.

## Consequences

Five sends after five reloads of the desktop app ended at the bottom; before the change most of them did not. `chat-view.client.spec.tsx` covers the clamped send. The anchoring part has no unit test, because jsdom has no layout.
