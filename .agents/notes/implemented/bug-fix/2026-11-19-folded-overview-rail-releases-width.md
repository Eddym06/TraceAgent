# Agent Note: Folded Overview rail releases its column width

Status: implemented

## Problem

`packages/client/ui-sidebar-right/src/client/shell/OverviewRail.module.css` kept `.rail` at `width: 224px` whether open or folded, reserving an unused column beside the transcript. Changing `.rail:not([data-open])` to `width: auto` alone widened the folded rail to 237 px because the hidden `.panel` rows inside the grid still sized the column track.

## Decision

`OverviewRail.module.css` sets `width: auto` on `.rail:not([data-open])` and collapses `.rail:not([data-open]) .panel` with `width: 0; overflow: hidden` plus `transition: visibility 220ms, width 0s 220ms`. Waiting 220 ms before zeroing width lets the rows finish sliding up during the fold animation and stops them from sizing the column once folded.

## Alternatives considered

**Apply `display: none` on `.panel` while folded.** Rejected: immediate `display: none` cancels the 220 ms grid-row fold transition.

**Float the folded toggle out of flow with `position: fixed`.** Rejected: moving the toggle out of the grid column requires coordinating placement with right-sidebar and scrollbars.

## Consequences

The folded Overview rail shrinks from 224 px to 143 px (the Overview toggle pill plus 8 px padding), returning 81 px to the conversation transcript while preserving the 220 ms open and fold transition.
