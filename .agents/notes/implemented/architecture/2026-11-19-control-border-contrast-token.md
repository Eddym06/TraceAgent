# Agent Note: Control border contrast token (--ta-line-control)

Status: implemented

## Problem

Interactive form controls in client plugins styled their borders with `--dsw-alias-border-l4` (`--ta-line-4`), which measured 1.50:1 in light mode and 1.81:1 in dark mode against `--ta-canvas`. Under WCAG 1.4.11, interactive control boundaries require at least 3:1 contrast against adjacent surfaces, whereas raising `--ta-line-4` directly would darken passive card outlines and hairline dividers throughout the interface.

## Decision

`packages/client/ui-theme/src/styles/traceagent-tokens.css` defines `--ta-line-control` separately from `--ta-line-4`: `oklch(0.2 0.03 265 / 0.5)` in light mode, `oklch(1 0 0 / 0.36)` in dark mode, `oklch(0.2 0.03 265 / 0.9)` in light high contrast, and `oklch(1 0 0 / 0.82)` in dark high contrast. Form control boundaries (`Button` outline, `Input`, `Switch` off track, `QuestionComposer` quiz checkbox, and text inputs, textareas, and add buttons across settings, goal, workspace, directory picker, preset, and remote access modules) switch to `--ta-line-control`, while cards and dividers retain `--dsw-alias-border-*`. `docs/design/scripts/contrast.mjs` and `packages/client/ui-theme/tests/traceagent-tokens.client.spec.ts` composite translucent tokens in gamma-encoded sRGB (matching browser blending) and assert >=3:1 for `--ta-line-control` against `--ta-canvas` and `--ta-surface-1..3`.

## Alternatives considered

**Raise `--ta-line-4` to 3:1.** Rejected: `--ta-line-4` feeds general structural borders across cards and panels, so raising it globally makes non-interactive dividers visually heavy.

**Define opaque hex or per-surface border tokens.** Rejected: translucent ink and white values adapt across `--ta-canvas` and `--ta-surface-1..3` with one token while remaining >=3.24:1 on every surface.

## Consequences

Control boundaries meet 3:1 across all four palettes and surfaces 1–3 without darkening passive hairlines; new interactive inputs must consume `--ta-line-control` rather than `--dsw-alias-border-*`.
