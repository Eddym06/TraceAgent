# Agent Note: A silver signal and Geist as the interface faces

Status: implemented

## Problem

Keyboard focus used the same graphite as body text, so the focus ring and the selected session did not stand apart from content, and `--ta-signal` was defined in `traceagent-brand.css` as a hex `light-dark()` pair outside the token sheet. The interface face was Inter, whose `1`, `l` and `I` are near-identical bars, in a tool that shows paths, hashes and code on every screen.

## Decision

- `--ta-signal` is defined once, in `traceagent-tokens.css`: a cool silver, `oklch(0.5 0.012 255)` on light (5.5:1 on the canvas) and `oklch(0.8 0.014 255)` on dark (10:1). `--ta-signal-soft` is its fill. `--ta-focus` resolves to `--ta-signal` in both palettes; the high-contrast palettes keep their own focus colors.
- `--ta-link` is a steel grey, `oklch(0.45 0.025 240)` on light (6.7:1) and `oklch(0.76 0.028 240)` on dark (8.7:1). Markdown links and file mentions carry a dotted underline at rest that turns solid on hover and focus; the high-contrast palettes keep their own link colors.
- The interface face is Geist and the code face is Geist Mono, loaded by `apps/web/src/main.ts`; Inter and JetBrains Mono stay in the font stacks as fallbacks and are loaded only by the `?catalog` typeface comparison.
- The owner authorized shipping the four OFL-1.1 packages (Geist, Geist Mono, IBM Plex Sans, IBM Plex Mono) in `scripts/gen-third-party-notices.ts`.

## Alternatives considered

- **A muted indigo signal.** Rejected by the owner as generic; saturated hues read as cheap against the graphite palette.
- **A monochrome signal** (near-black on light, white on dark). Barely distinguishable from the existing graphite focus.
- **IBM Plex Sans.** More character, but it pulls the product toward a corporate look; Geist fixes the `1`/`l`/`I` ambiguity while staying quiet.

## Consequences

- The selected session bar, the focus ring and the atmosphere gradients that mix `--ta-signal` render in silver.
- The `?catalog` page keeps the token and typeface comparisons, so the decision can be revisited against the alternatives.
