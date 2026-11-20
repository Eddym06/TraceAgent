# Agent Note: Render the brand glyph only on the running Turn

Status: implemented

## Problem

`TurnProcessNodeView` rendered a 30 px static `TraceGlyph` on every closed Turn's summary pill, repeating the brand mark on every Turn across long sessions and carrying `sawLive` finish-animation state that outlived the Turn.

## Decision

`packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx` renders `TraceGlyph` (`mode="loader"`) only while `live` is true and removes the `sawLive` state and finish transition; closed Turns render only their label, checkmark, and chevron. `packages/client/ui-chat/tests/chat-view.client.spec.tsx` asserts that a closed Turn's process control contains no SVG brand glyph. The [TraceGlyph Agent Note](../feature/2026-10-27-trace-glyph.md) is updated in place to reflect this wiring.

## Alternatives considered

**Shrink the static glyph on closed Turns.** Rejected: repeating a miniature brand logo on every historical row still creates visual noise across multi-turn sessions.

**Remove the glyph from running Turns as well.** Rejected: the live loader glyph marks active work alongside the app mark without repeating across history.

## Consequences

The brand glyph appears only on the app mark and the currently running Turn; closed Turn rows are quieter and drop the `sawLive` finish-animation code path.
