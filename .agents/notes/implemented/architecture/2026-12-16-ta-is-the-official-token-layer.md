# Agent Note: --ta-* is the official token layer

Status: implemented

## Problem

Feature stylesheets still read 51 inherited `--dsw-*` names in 256 places across `packages/client`, plus 105 `--ds-*` reads and about 140 more in extension and experimental packages. Three of those names (`--dsw-font`, `--dsw-font-mono`, `--dsw-font-family-mono`) and `--dsw-alias-fill-l2` were never defined, so their components fell back to system faces or a transparent fill. The two layers made every new component choose between them, and plugins had no list of the names that stay stable.

## Decision

- `--ta-*` is the official layer. Feature CSS, inline styles and TypeScript read only `--ta-*`. The `--dsw-*` and `--ds-*` names stay defined in the theme's own sheets as aliases for stylesheets outside the repository.
- The token sheet gains what the inherited names covered: `--ta-font-sans` and `--ta-font-mono`; complete `--ta-type-*` font shorthands (the prose styles sit in `gradient-shadow-text.css` beside the `--ta-content-font-*` calc they read); a three-level `--ta-elevation-{0,1,2}` declared per element with a body-level `--ta-elevation-stroke-color`; `--ta-on-tooltip`; and fixed-hue `--ta-file-type-*`, `--ta-chart-*` and `--ta-ansi-bright-blue` for file kinds, chart categories and terminal colour.
- Where a fixed colour marked a selection (the active trajectory turn, a selected preset card or appearance swatch) it takes `--ta-signal`; the deliverable tile and the guide glyph take surface and ink steps instead of fixed neutrals.
- Elevated boxes draw their hairline through the elevation stroke, never a neutral border beside it, and neutral borders and dividers are 0.5px. The elevation spec checks `--ta-line-*` and `--ta-elevation-*` as well as the legacy names, and exempts borders mixed with a state colour.
- `pnpm run lint:css` covers every package and rejects `var(--dsw-` and `var(--ds-` outside the theme sheets; the `dsw-baseline.json` ratchet covers every package's `src`. `contrast.mjs` checks `--ta-ink-4` and `--ta-link` on every surface, tooltip text, and the signal. `TOKENS.md` lists the families public to plugins.
- The model-facing slot catalog tells the agent to use `var(--ta-surface-1)` and `var(--ta-ink)` when it builds UI.

## Alternatives considered

- **Rename `--dsw-*` in place.** Breaks every stylesheet outside the repository at once; aliases keep them working while the repository reads only `--ta-*`.
- **One `--ta-*` name per legacy name.** Carries the inherited sprawl (51 names for a dozen roles) into the official layer; mapping to roles keeps the layer small.

## Consequences

- Removing the legacy sheets (`design-platform.css` and the `--dsw-*` parts of `gradient-shadow-text.css`, `scrollbar.css` and `corner-shape.css`) needs only a release note for external stylesheets; no repository code reads them.
- Type styles and elevation follow a column-scoped `--ta-font-*` or stroke-colour override only where they are declared per element; the type styles are declared on `body`.
