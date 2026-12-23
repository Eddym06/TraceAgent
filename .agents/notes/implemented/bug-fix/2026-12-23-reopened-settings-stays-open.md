# Agent Note: a reopened Settings panel stays open

Status: implemented

## Problem

Closing Settings waits for the shrink animation and also arms a safety timer. When the timer fired first and the animation reported later, the panel's close ran a second time and closed a panel the reader had opened again meanwhile. On a slow machine the dialog vanished by itself.

## Decision

`SettingsPanel` unmounts on whichever of the two arrives first and ignores the other.

## Alternatives considered

**Cancel the animation when the timer fires.** Rejected: a cancelled animation rejects `finished`, which runs the same callback.

## Consequences

A late animation report has no effect.
