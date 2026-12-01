# Agent Note: Hilo token architecture, ?catalog showcase, CSS ratchet, and accessibility gates

Status: implemented

## Problem

After initial OKLCH token adoption, TraceAgent still lacked a reference primitive ramp layer (`--ta-ref-*`), had fluid `clamp(...)` type tokens paired with 432 raw pixel font-size literals and fractional inline-code sizes (`11.375px`/`12.25px`), left 1 004 `--dsw-*` client references unmigrated alongside ununified `backdrop-filter: blur(...)` masks and an animating purple gradient in `RemoteAccessAction`, had no machine-readable DTCG export or compact token handbook, had no isolated primitive showcase or pixel/a11y harnesses, and failed CSS/ARIA checks in several empty states.

## Decision

The Hilo design system in `packages/client/ui-theme/src/styles/traceagent-tokens.css` and `traceagent-brand.css` now exposes `--ta-ref-*` reference ramps, fixed type scale tokens (`11/12/13/14/15/17/22 px` via `--ta-text-{2xs,xs,sm,md,body,lg,xl}`), component tokens (`--ta-{modal,menu,toast,switch,input,toolbar}-*`), and unified `--ta-mask-blur`, while retaining the `--dsw-*` compatibility layer and `--dsw-alias-scrollbar-*` / `--dsw-elevation-*` contract tokens (`docs/design/dsw-baseline.json` lowered to `299`).

Zero-dependency Node scripts (`docs/design/scripts/gen-tokens-doc.mjs` and `export-dtcg.mjs`) generate and `--check` `docs/design/TOKENS.md` (under 250 lines) and deterministic W3C DTCG JSON at `tokens/hilo.tokens.json`, verified in `packages/client/ui-theme/tests/tokens-doc.client.spec.ts` and referenced by `.agents/skills/traceagent-ui-tokens/SKILL.md`.

`apps/web/src/main.ts` lazily mounts `apps/web/src/catalog/CatalogPage.tsx` on `?catalog` with locale-owned copy (`apps/web/src/catalog/locales.ts`) and DOM-only switching across the four palettes without persisting preferences; `stylelint.config.mjs` + `docs/design/scripts/lint-css.mjs` (`pnpm run lint:css`) enforce hex, pixel radius, and fixed outline rules against `docs/design/stylelint-baseline.json`; `docs/design/scripts/visual-regression.mjs` and `axe-audit.mjs` run Playwright (`pixelmatch`/`pngjs` and `axe-core`) against an isolated `traceagent web` instance on port `3190`, backing fixes in `InputBar.tsx` (removing invalid `aria-expanded` on `role="textbox"`), `WorkspaceBrowser.tsx` (guarding `role="tree"` and adding `role="group"`), and `CommandPalette.tsx` (`aria-label` on `role="listbox"`).

## Alternatives considered

**Adopt Style Dictionary for DTCG generation.** Rejected: adding an external token build pipeline duplicates parsing logic that a deterministic zero-dependency script handles directly from the authoritative CSS sheets without external toolchain churn.

**Run Playwright visual regression and `axe-core` against dev ports `3080`/`4005`/`5175` or Storybook.** Rejected: dedicated port `3190` with an isolated temporary `TA_HOME` and the lazy `?catalog` route keeps live developer sessions untouched and avoids adding Storybook infrastructure.

## Consequences

Client packages hold zero remaining unmigrated semantic `--dsw-*` usages, token docs and DTCG outputs are drift-tested in Vitest, new CSS color/radius/outline regressions fail `pnpm run lint:css`, Playwright `pixelmatch` and `axe-core` baselines (`critical: 0`, `serious: 0`) live in `docs/design/`, and `MarkdownText.module.css`'s intentional `0.875em` inline-code ratio remains documented rather than flattened.
