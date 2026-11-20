# Agent Note: Unify keyboard focus rings on --ta-focus-ring and --ta-ring-width

Status: implemented

## Problem

`packages/client/ui-theme/src/styles/traceagent-brand.css` redefined `--ta-focus-ring` as the brand signal at 60% opacity and enforced `outline: 2px` through a selector more specific than `traceagent-tokens.css`. As a result, the 3px high-contrast `--ta-ring-width` never took effect and the translucent focus ring fell below the opaque `--ta-focus` contrast target. Component stylesheets (`TurnTailNodeView.module.css`, `undo-dialog.module.css`, and `Switch.module.css`) also hardcoded `2px` or alternative ring colors, and `[role='option']` was missing from the shared `:focus-visible` selector.

## Decision

`traceagent-brand.css` drops its `--ta-focus-ring` override and competing `:focus-visible` rule. `packages/client/ui-theme/src/styles/traceagent-tokens.css` defines `--ta-focus-ring: var(--ta-focus)` once, adds `[role='option']` to the single `:focus-visible` rule using `--ta-ring-width` and `--ta-focus-ring`, and updates `TurnTailNodeView.module.css`, `undo-dialog.module.css`, and `Switch.module.css` to consume those same two tokens. `packages/client/ui-theme/tests/traceagent-tokens.client.spec.ts` asserts that `traceagent-brand.css` neither redefines `--ta-focus-ring` nor hardcodes an outline width, and verifies `--ta-focus` >=3:1 on `--ta-canvas` and `--ta-surface-1`.

## Alternatives considered

**Duplicate `--ta-focus-ring` in each dark and high-contrast block.** Rejected: aliasing `--ta-focus-ring` to `var(--ta-focus)` keeps one place to maintain across all four palettes.

**Increase specificity in `traceagent-tokens.css` without editing `traceagent-brand.css`.** Rejected: leaving dead overrides in `traceagent-brand.css` preserves conflicting authority over focus styling.

## Consequences

Every focusable control shares one opaque focus ring that clears 3:1 (4.98:1 light, 11.65:1 dark, 9.62:1 HC light, 15.18:1 HC dark) and widens to 3px in high contrast; component styles must not hardcode `outline` width or color.
