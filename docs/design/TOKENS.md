# TraceAgent Design Tokens ("Hilo")

Generated from [traceagent-tokens.css](../../packages/client/ui-theme/src/styles/traceagent-tokens.css), [traceagent-brand.css](../../packages/client/ui-theme/src/styles/traceagent-brand.css), and [contrast.mjs](scripts/contrast.mjs). Regenerate with `node docs/design/scripts/gen-tokens-doc.mjs` and update machine-readable DTCG output with `node docs/design/scripts/export-dtcg.mjs`; machine-readable catalog: [hilo.tokens.json](../../tokens/hilo.tokens.json).

## 1. Three Token Layers

1. **Reference palette (`--ta-ref-*`, 79 tokens):** raw OKLCH ramps for `neutral`, `graphite`, `teal`, `amber`, `red`, and `green`; never use `--ta-ref-*` directly in feature CSS.
2. **Semantic tokens (`--ta-*`):** role-based surfaces, ink, lines, accent, status, risk, type scale, radii, spacing, and motion mapped cleanly across Light, Dark, HC Light, and HC Dark.
3. **Component tokens (`--ta-{modal,menu,toast,switch,input,toolbar}-*`):** per-primitive geometry and surface aliases referencing semantic `--ta-*` tokens.

## 2. Surfaces, Ink, Status, and Contrast

| Token | Light | Dark | HC Light | HC Dark |
| --- | --- | --- | --- | --- |
| `--ta-canvas` | `#f3f4f7` | `#111318` | `#f3f4f7` | `#111318` |
| `--ta-surface-1` | `#ffffff` | `#171a21` | `#ffffff` | `#171a21` |
| `--ta-surface-2` | `#eceef3` | `#1e222b` | `#eceef3` | `#1e222b` |
| `--ta-surface-3` | `#e3e6ed` | `#262b36` | `#e3e6ed` | `#262b36` |
| `--ta-overlay` | `#dfe3eb` | `#2f3542` | `#dfe3eb` | `#2f3542` |
| `--ta-ink` | `oklch(0.2 0.025 265)` | `oklch(0.96 0.006 265)` | `oklch(0.1 0.02 265)` | `oklch(1 0 0)` |
| `--ta-ink-2` | `oklch(0.4 0.02 265)` | `oklch(0.8 0.01 265)` | `oklch(0.22 0.02 265)` | `oklch(0.93 0.004 265)` |
| `--ta-ink-3` | `oklch(0.5 0.016 265)` | `oklch(0.68 0.012 265)` | `oklch(0.3 0.02 265)` | `oklch(0.86 0.006 265)` |
| `--ta-ink-4` | `oklch(0.53 0.012 265)` | `oklch(0.645 0.012 265)` | `oklch(0.38 0.02 265)` | `oklch(0.76 0.008 265)` |
| `--ta-on-ink` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` |
| `--ta-accent` | `#3f4451` | `#c8cdd6` | `oklch(0.27 0.016 265)` | `oklch(0.86 0.006 265)` |
| `--ta-on-accent` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` |
| `--ta-line-1` | `oklch(0.2 0.03 265 / 0.05)` | `oklch(1 0 0 / 0.06)` | `oklch(0.25 0.03 265 / 0.4)` | `oklch(1 0 0 / 0.4)` |
| `--ta-line-3` | `oklch(0.2 0.03 265 / 0.13)` | `oklch(1 0 0 / 0.14)` | `oklch(0.22 0.03 265 / 0.74)` | `oklch(1 0 0 / 0.66)` |
| `--ta-line-control` | `oklch(0.2 0.03 265 / 0.5)` | `oklch(1 0 0 / 0.36)` | `oklch(0.2 0.03 265 / 0.9)` | `oklch(1 0 0 / 0.82)` |
| `--ta-focus` | `#4a5060` | `#b4bac6` | `oklch(0.38 0.16 255)` | `oklch(0.9 0.14 100)` |
| `--ta-ok` | `oklch(0.52 0.15 152)` | `oklch(0.75 0.16 152)` | `oklch(0.52 0.15 152)` | `oklch(0.75 0.16 152)` |
| `--ta-warn-label` | `oklch(0.55 0.13 68)` | `oklch(0.82 0.15 82)` | `oklch(0.55 0.13 68)` | `oklch(0.82 0.15 82)` |
| `--ta-err` | `oklch(0.56 0.2 25)` | `oklch(0.7 0.19 25)` | `oklch(0.56 0.2 25)` | `oklch(0.7 0.19 25)` |
| `--ta-state-running` | `#3f4451` | `#c8cdd6` | `oklch(0.27 0.016 265)` | `oklch(0.86 0.006 265)` |
| `--ta-state-waiting-text` | `oklch(0.5 0.11 68)` | `oklch(0.8 0.14 78)` | `oklch(0.4 0.1 68)` | `oklch(0.9 0.14 85)` |
| `--ta-state-blocked-text` | `oklch(0.5 0.19 25)` | `oklch(0.7 0.17 25)` | `oklch(0.42 0.17 25)` | `oklch(0.8 0.17 25)` |
| `--ta-state-done-text` | `oklch(0.5 0.12 155)` | `oklch(0.74 0.14 155)` | `oklch(0.38 0.11 155)` | `oklch(0.86 0.15 155)` |
| `--ta-risk-low` | `oklch(0.47 0.02 250)` | `oklch(0.72 0.02 250)` | `oklch(0.35 0.02 250)` | `oklch(0.85 0.02 250)` |
| `--ta-risk-medium-text` | `oklch(0.5 0.11 68)` | `oklch(0.8 0.14 78)` | `oklch(0.4 0.1 68)` | `oklch(0.9 0.14 85)` |
| `--ta-risk-high-text` | `oklch(0.5 0.19 25)` | `oklch(0.7 0.17 25)` | `oklch(0.42 0.17 25)` | `oklch(0.8 0.17 25)` |

| Pair (fg / bg) | Light | Dark | HC Light | HC Dark |
| --- | --- | --- | --- | --- |
| `--ta-ink` / `--ta-canvas` | - | - | - | - |
| `--ta-ink-3` / `--ta-canvas` | - | - | - | - |
| `--ta-ink-4` / `--ta-canvas` | - | - | - | - |
| `--ta-accent` / `--ta-canvas` | - | - | - | - |
| `--ta-err` / `--ta-canvas` | - | - | - | - |
| `--ta-line-control` / `--ta-canvas` | - | - | - | - |
| `--ta-focus` / `--ta-canvas` | - | - | - | - |

## 3. Typography, Layout, Motion, and Glass

| Category | Tokens | Values |
| --- | --- | --- |
| Type scale | `--ta-text-{2xs,xs,sm,md,body,lg,xl,display}` | `11px / 12px / 13px / 14px / 15px / 17px / 22px / clamp(26px,4vw,32px)` |
| Spacing | `--ta-space-{1..6}` | `calc(4px * var(--ta-density)) / calc(8px * var(--ta-density)) / calc(12px * var(--ta-density)) / calc(16px * var(--ta-density)) / calc(24px * var(--ta-density)) / calc(32px * var(--ta-density))` |
| Radius | `--ta-radius-{1..4}`, `card`, `pill` | `undefined / undefined / undefined / undefined / 14px / 999px` |
| Focus & border | `--ta-ring-width`, `--ta-line-focus`, `--ta-line-4` | `2px`, `--ta-focus`, subtle neutral border (exempt from 3:1 control floor) |
| Motion | `--ta-dur-{fast,base,slow,sweep}`, `--ta-ease-out` | `var(--ta-dur-1) / var(--ta-dur-2) / var(--ta-dur-3) / undefined`, `cubic-bezier(0.22, 1, 0.36, 1)` |
| Masks & glass | `--ta-mask-blur`, `--ta-glass-bg`, `--ta-glass-blur` | `blur(2px)`, frosted floating overlay (`--ta-layer-3` tint); mobile bars stay opaque `--ta-surface-2` |

## 4. Component Tokens

| Component | Tokens |
| --- | --- |
| Modal | `--ta-modal-radius` (`24px`), `--ta-modal-padding-x` (`24px`), `--ta-modal-bg` (`--ta-layer-2`) |
| Menu | `--ta-menu-radius` (`20px`), `--ta-menu-padding` (`4px`), `--ta-menu-bg` (`--ta-layer-3`), `--ta-menu-item-height` (`40px`), `--ta-menu-item-radius` (`--ta-radius-md`) |
| Toast | `--ta-toast-radius` (`--ta-radius-lg`), `--ta-toast-bg` (`--ta-ink-2`), `--ta-toast-fg` (`--ta-on-ink`) |
| Switch | `--ta-switch-width` (`36px`), `--ta-switch-height` (`20px`), `--ta-switch-thumb-size` (`16px`), `--ta-switch-track-off` (`--ta-line-control`), `--ta-switch-track-on` (`--ta-ink`), `--ta-switch-thumb-bg` (`--ta-on-ink`) |
| Input & Toolbar | `--ta-input-height` (`32px`), `--ta-input-radius` (`8px`), `--ta-input-bg` (`--ta-surface-1`), `--ta-input-border` (`--ta-line-control`), `--ta-input-border-focus` (`--ta-ink`), `--ta-toolbar-fill`, `--ta-toolbar-hover` |

## 5. Authoring Rules ("Usa X, no Y")

| Use | Never use | Reason |
| --- | --- | --- |
| Semantic `--ta-*` or component `--ta-{comp}-*` | New `--dsw-*` semantic aliases or `--ta-ref-*` directly in views | Keeps HC modes and light/dark remapping automatic |
| Fixed scale `--ta-text-{2xs,xs,sm,md,body,lg,xl}` | Raw `11..22px` literals or `clamp()` in feature CSS | Prevents fractional px and density jitter |
| `--ta-radius-{1..4}` / component radius tokens | Ad-hoc `border-radius: 5px` / arbitrary px | Enforced by `pnpm run lint:css` |
| `transform` / `opacity` animations + `prefers-reduced-motion` guard | Animated `left`/`filter: blur()`/`box-shadow` | Avoids layout/repaint stalls |
| Palette contrast via `node docs/design/scripts/contrast.mjs current` | Unchecked custom hex literals (`#...`) | Enforced by `pnpm run lint:css` and contrast gate |
