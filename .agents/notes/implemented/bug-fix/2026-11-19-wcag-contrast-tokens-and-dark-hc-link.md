# Agent Note: WCAG AA contrast tokens and dark high-contrast link fix

Status: implemented

## Problem

Several semantic text tokens in `packages/client/ui-theme/src/styles/traceagent-tokens.css` failed WCAG AA 4.5:1 contrast against `--ta-canvas`: light `--ta-ink-4` measured 3.49:1, dark `--ta-ink-4` measured 4.14:1, light `--ta-accent` measured 3.73:1, and light and high-contrast-light `--ta-ok` measured 3.26:1. In dark high-contrast mode, `--ta-link` measured 1.67:1 because `body[data-ta-contrast='high']` set the light-mode dark violet `oklch(0.36 0.17 272)` and neither dark high-contrast block overrode it, so links on dark high-contrast backgrounds became near-invisible.

## Decision

`traceagent-tokens.css` raises the failing text tokens to clear 4.5:1 across all four palettes: light `--ta-ink-4` moves to `oklch(0.53 0.012 265)` (5.06:1), dark `--ta-ink-4` moves to `oklch(0.645 0.012 265)` (5.84:1), light `--ta-accent` moves to `oklch(0.5 0.125 200)` (5.11:1) with `--ta-accent-hover` at `0.44` and `--ta-accent-strong` at `0.45` so hover and pressed states stay darker, and light `--ta-ok` moves to `oklch(0.52 0.15 152)` (4.86:1). Both `body[data-ds-dark-theme][data-ta-contrast='high']` and the `prefers-contrast: more` dark rule define `--ta-link: oklch(0.88 0.1 275)` (12.92:1). `packages/client/ui-theme/tests/traceagent-tokens.client.spec.ts` merges blocks in exact CSS cascade order and asserts 4.5:1 on `--ta-canvas` and surfaces for captions, accent, `--ta-ok`, and `--ta-link`.

## Alternatives considered

**Treat `--ta-ink-4` as decorative 3:1 only.** Rejected: existing components already consume `--ta-ink-4` via `--dsw-alias-label-caption` for readable captions, so keeping it below 4.5:1 leaves visible UI text failing AA.

**Shift `--ta-accent` to hue 195 at the same time.** Deferred: changing hue from 200 to 195 is a brand-palette change rather than a contrast fix, and 200 at lightness 0.50 already passes 4.5:1 on `--ta-canvas` and `--ta-surface-1..3`.

## Consequences

Caption, accent, success, and dark high-contrast link text pass 4.5:1 across light, dark, and both high-contrast modes without changing component stylesheets, and the token spec fails on any cascade regression.
