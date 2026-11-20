# Agent Note: Closed mobile navigation drawer is marked inert

Status: implemented

## Problem

In mobile layout, `packages/client/ui-layout/src/client/AppFrame.tsx` closed `.mobileDrawer` by translating it off-screen with `translateX` alone. Measured in the running app at 390 px, all 31 sidebar buttons remained at negative left offsets in the keyboard Tab order and in the screen-reader accessibility tree.

## Decision

`AppFrame.tsx` sets the HTML `inert` attribute on `.mobileDrawer` whenever `!drawerOpen`. `packages/client/ui-layout/tests/app-frame.client.spec.tsx` asserts that the closed drawer carries `inert`, loses it when opened, and regains it when closed via back navigation.

## Alternatives considered

**Unmount the sidebar when the mobile drawer is closed.** Rejected: unmounting discards sidebar scroll position, expanded tree state, and search input across toggles.

**Set `aria-hidden="true"` without `inert`.** Rejected: `aria-hidden` hides nodes from screen readers but leaves off-screen buttons focusable in the keyboard Tab sequence.

## Consequences

Off-screen mobile drawer controls are unreachable by both keyboard focus and assistive technology while closed, and sidebar state stays intact across open/close transitions.
