# Agent Note: composer access chip shows the confinement state

Status: implemented

## Problem

The composer's access chip rendered every preset with the same neutral chip chrome. A person had to read the preset name or move the Sandbox switch to know whether the session currently holds full disk access or runs confined, and the two states looked interchangeable at a glance. The distinction matters because Full access removes the sandbox fence entirely.

## Decision

The access chip carries the session's confinement state beside its mode name.

- **Tint follows confinement, not the preset table.** `data-access` is `full-access` only for the `danger-full-access` preset and `sandboxed` for every other preset, matching the Sandbox switch's on/off rule. Full access uses the warning token tint; confined uses the success token tint. Both mixes derive from `--dsw-alias-state-*` tokens, so light and dark themes keep their contrast.
- **Shape and text remain the non-color identifiers.** Each preset keeps its own shield glyph, the chip keeps the preset label, and the accessible name stays `Access mode, current: <mode>`. Tint is an additional scan cue, never the only signal.
- **`data-preset` exposes the machine value for styling and tests** without making presentation depend on a localized label.

## Alternatives considered

- **A separate status badge beside the chip.** Rejected: it duplicates the mode name and widens a composer row that already collapses at 460px.
- **Coloring the Sandbox switch track only.** Rejected: when the host offers no `workspace-write` preset the switch is absent, while the access chip is the one control every host renders.
- **A bottom status bar.** Deferred: the composer is the surface that owns the access decision, and a second bar would need its own slot and lifecycle for the same fact.

## Consequences

The chip background is tinted in every session, including Full access, so access state is visible without opening the menu. The composer still collapses to the glyph and chevron on narrow widths; the glyph plus accessibility name keep the state readable there. Tests assert the data attributes, accessible name, and switch agreement for both states.
