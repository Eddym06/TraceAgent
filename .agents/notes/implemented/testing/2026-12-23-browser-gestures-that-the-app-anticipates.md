# Agent Note: browser tests stop racing gestures the app performs itself

Status: implemented

## Problem

Two required browser files failed at random on pull requests.

`preview-boot` clicked "Load earlier" and timed out. Playwright scrolls a control into view before it clicks, and the Chat view loads the earlier page as soon as that row comes into view, so the row left the document between the scroll and the click. `stats-paged-history` and `chat-long-interactions` used the same click.

`subagent-conversation` hovered the "3 subagents" action and waited for a catalog request that never came. Earlier steps leave the pointer on that action, and the reload keeps it there. The catalog opens on pointer entry, so a hover from the same place either does nothing or arrives after the menu has already opened by itself. One failed case left its shared page in the wrong state for the eight cases after it.

## Decision

`apps/web/tests/support.ts` owns both gestures. `requestEarlierHistory` waits for the paging row, clicks it, and accepts that the row may page by itself first; each caller already asserts the history it expects. `hoverFromOutside` moves the pointer off the target before it hovers. The stale-catalog case also moves the pointer away before its reload, so the menu cannot open while the page loads.

The scenarios and their assertions stay as they were: history paging and reaching a subagent from its parent are both things a user does.

## Alternatives considered

**Remove the files.** Rejected: each covers behavior a user would miss, and the failures came from the gestures, not from what the files assert.

**Scroll to the top and never click.** Rejected for these files: `chat-scroll-contract` already covers automatic paging, and the row remains the way to retry a failed page.

**Leave them to the second attempt.** Rejected: the second attempt covers causes nobody has found yet.

## Consequences

A row that detaches because of a real defect no longer fails at the click. It fails at the caller's assertion, which names the missing history.
