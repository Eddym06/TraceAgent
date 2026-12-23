# Agent Note: the reading position is saved when the chat view is left

Status: implemented

## Problem

The chat view saved the reader's position on scroll events. A reflow or late layout moves the rows without one, so switching conversations or views and coming back could land a few pixels off.

## Decision

`ChatView` reads the position once more in a layout-effect cleanup, while its rows are still in the document. It skips the read while following the bottom and when the view has no height.

## Alternatives considered

**Save again whenever the column resizes.** Rejected: the offset can move without the column changing size, so the saved value stayed stale.

## Consequences

The restored offset matches what was on screen when the reader left. The browser scenario now samples its reference after the breakpoint reflow settles.
