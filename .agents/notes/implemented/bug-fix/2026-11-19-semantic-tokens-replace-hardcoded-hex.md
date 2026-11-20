# Agent Note: Replace hardcoded hex colors in component styles with semantic tokens

Status: implemented

## Problem

Component stylesheets held hardcoded hex fallbacks behind undefined CSS variables (`--dsw-alias-label-danger`, `--dsw-alias-surface-overlay`, `--dsw-alias-state-warning-primary`, `--ds-color-muted`, and `--ds-color-text`). Because those variables were absent from `traceagent-tokens.css`, `ChatSearch` rendered a white `#fff` box in dark mode, `ModeSelect` and mobile status strips rendered literal `#e5484d` and `#d9a21b`, and `TranscriptViewRow` fell back to dark-theme grays in light mode. Buttons and badges on solid `--ta-accent` and `--ta-err` fills also used literal `#fff` foregrounds, which fell to ~1.9:1 on bright dark-theme fills.

## Decision

`packages/client/ui-theme/src/styles/traceagent-tokens.css` adds `--ta-on-accent` and `--ta-on-err` (both aliased to `--ta-on-ink`) so foregrounds on solid accent and error fills flip to dark in dark mode. Affected component stylesheets (`ModeSelect`, `FileCard`, `ChatSearch`, `MessageItem`, `TranscriptViewRow`, `MobileHeader`, `StatusStrip`, `VoiceButton`, `HeroShell`, `InputBar`, and `BackgroundChip`) replace hardcoded hex colors and broken fallbacks with `--ta-*` tokens (`--ta-err`, `--ta-accent`, `--ta-on-ink`, `--ta-on-accent`, `--ta-on-err`, `--ta-surface-1`, `--ta-ink`, `--ta-ink-3`, `--ta-warn`, `--ta-warn-label`). SVG masks (`#000`/`#fff`), `TraceGlyph` SVG masks, `DropOverlay`/file-icon artwork, shiki themes, and `--ta-signal` in `traceagent-brand.css` stay untouched. `packages/client/ui-theme/tests/traceagent-tokens.client.spec.ts` asserts >=4.5:1 for `--ta-on-accent` on `--ta-accent` and `--ta-on-err` on `--ta-err` across all four palettes.

## Alternatives considered

**Define the three missing `--dsw-alias-*` names in `traceagent-tokens.css`.** Rejected: those names are absent from `design-platform.css`, and `traceagent-tokens.client.spec.ts` enforces exact parity with inherited platform aliases.

**Add `[data-ds-dark-theme]` hex overrides per component.** Rejected: semantic `--ta-*` tokens already switch across light, dark, and high contrast without per-component theme rules.

## Consequences

Component fills and foregrounds adapt across all four palettes and maintain >=4.5:1 contrast on solid accent and error surfaces; no new component styles may introduce literal hex fallbacks.
