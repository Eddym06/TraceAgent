# TraceAgent Design Tokens ("Hilo")

Generated from [traceagent-tokens.css](../../packages/client/ui-theme/src/styles/traceagent-tokens.css), [traceagent-brand.css](../../packages/client/ui-theme/src/styles/traceagent-brand.css), and [contrast.mjs](scripts/contrast.mjs). Regenerate with `node docs/design/scripts/gen-tokens-doc.mjs` and update machine-readable DTCG output with `node docs/design/scripts/export-dtcg.mjs`; machine-readable catalog: [hilo.tokens.json](../../tokens/hilo.tokens.json).

## 1. Three Token Layers

1. **Reference palette (`--ta-ref-*`, 59 tokens):** raw OKLCH ramps for `neutral`, `graphite`, `teal`, `amber`, `red`, and `green`; never use `--ta-ref-*` directly in feature CSS.
2. **Semantic tokens (`--ta-*`):** role-based surfaces, ink, lines, accent, status, risk, type scale, radii, spacing, and motion mapped cleanly across Light, Dark, HC Light, and HC Dark.
3. **Component tokens (`--ta-{modal,menu,toast,switch,input,toolbar}-*`):** per-primitive geometry and surface aliases referencing semantic `--ta-*` tokens.

## 2. Surfaces, Ink, Status, and Contrast

| Token | Light | Dark | HC Light | HC Dark |
| --- | --- | --- | --- | --- |
| `--ta-canvas` | `oklch(0.9672 0.0041 271.4)` | `oklch(0.1869 0.0107 268.1)` | `oklch(0.9672 0.0041 271.4)` | `oklch(0.1869 0.0107 268.1)` |
| `--ta-surface-1` | `oklch(1 0 0)` | `oklch(0.2178 0.0145 266.9)` | `oklch(1 0 0)` | `oklch(0.2178 0.0145 266.9)` |
| `--ta-surface-2` | `oklch(0.949 0.007 268.5)` | `oklch(0.2519 0.0181 266.3)` | `oklch(0.949 0.007 268.5)` | `oklch(0.2519 0.0181 266.3)` |
| `--ta-surface-3` | `oklch(0.9247 0.01 267.4)` | `oklch(0.289 0.0214 265.8)` | `oklch(0.9247 0.01 267.4)` | `oklch(0.289 0.0214 265.8)` |
| `--ta-overlay` | `oklch(0.9151 0.0117 264.5)` | `oklch(0.3288 0.0245 265.6)` | `oklch(0.9151 0.0117 264.5)` | `oklch(0.3288 0.0245 265.6)` |
| `--ta-ink` | `oklch(0.2 0.025 265)` | `oklch(0.96 0.006 265)` | `oklch(0.1 0.02 265)` | `oklch(1 0 0)` |
| `--ta-ink-2` | `oklch(0.36 0.02 265)` | `oklch(0.86 0.008 265)` | `oklch(0.22 0.02 265)` | `oklch(0.93 0.004 265)` |
| `--ta-ink-3` | `oklch(0.44 0.016 265)` | `oklch(0.76 0.012 265)` | `oklch(0.3 0.02 265)` | `oklch(0.86 0.006 265)` |
| `--ta-ink-4` | `oklch(0.51 0.014 265)` | `oklch(0.66 0.012 265)` | `oklch(0.38 0.02 265)` | `oklch(0.76 0.008 265)` |
| `--ta-on-ink` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` |
| `--ta-accent` | `oklch(0.3871 0.0231 268.7)` | `oklch(0.8471 0.0136 262.4)` | `oklch(0.27 0.016 265)` | `oklch(0.86 0.006 265)` |
| `--ta-on-accent` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` | `oklch(1 0 0)` | `oklch(0.17 0.012 265)` |
| `--ta-line-1` | `oklch(0.2 0.03 265 / 0.05)` | `oklch(1 0 0 / 0.06)` | `oklch(0.25 0.03 265 / 0.4)` | `oklch(1 0 0 / 0.4)` |
| `--ta-line-3` | `oklch(0.2 0.03 265 / 0.13)` | `oklch(1 0 0 / 0.14)` | `oklch(0.22 0.03 265 / 0.74)` | `oklch(1 0 0 / 0.66)` |
| `--ta-line-control` | `oklch(0.2 0.03 265 / 0.5)` | `oklch(1 0 0 / 0.36)` | `oklch(0.2 0.03 265 / 0.9)` | `oklch(1 0 0 / 0.82)` |
| `--ta-focus` | `oklch(0.5 0.012 255)` | `oklch(0.8 0.014 255)` | `oklch(0.38 0.16 255)` | `oklch(0.9 0.14 100)` |
| `--ta-ok` | `oklch(0.52 0.15 152)` | `oklch(0.75 0.16 152)` | `oklch(0.52 0.15 152)` | `oklch(0.75 0.16 152)` |
| `--ta-warn-label` | `oklch(0.55 0.13 68)` | `oklch(0.82 0.15 82)` | `oklch(0.55 0.13 68)` | `oklch(0.82 0.15 82)` |
| `--ta-err` | `oklch(0.56 0.2 25)` | `oklch(0.7 0.19 25)` | `oklch(0.56 0.2 25)` | `oklch(0.7 0.19 25)` |
| `--ta-state-running` | `oklch(0.3871 0.0231 268.7)` | `oklch(0.8471 0.0136 262.4)` | `oklch(0.27 0.016 265)` | `oklch(0.86 0.006 265)` |
| `--ta-state-waiting-text` | `oklch(0.5 0.11 68)` | `oklch(0.8 0.14 78)` | `oklch(0.4 0.1 68)` | `oklch(0.9 0.14 85)` |
| `--ta-state-blocked-text` | `oklch(0.5 0.19 25)` | `oklch(0.7 0.17 25)` | `oklch(0.42 0.17 25)` | `oklch(0.8 0.17 25)` |
| `--ta-state-done-text` | `oklch(0.5 0.12 155)` | `oklch(0.74 0.14 155)` | `oklch(0.38 0.11 155)` | `oklch(0.86 0.15 155)` |
| `--ta-risk-low` | `oklch(0.47 0.02 250)` | `oklch(0.72 0.02 250)` | `oklch(0.35 0.02 250)` | `oklch(0.85 0.02 250)` |
| `--ta-risk-medium-text` | `oklch(0.5 0.11 68)` | `oklch(0.8 0.14 78)` | `oklch(0.4 0.1 68)` | `oklch(0.9 0.14 85)` |
| `--ta-risk-high-text` | `oklch(0.5 0.19 25)` | `oklch(0.7 0.17 25)` | `oklch(0.42 0.17 25)` | `oklch(0.8 0.17 25)` |

| Pair (fg / bg) | Light | Dark | HC Light | HC Dark |
| --- | --- | --- | --- | --- |
| `--ta-ink` / `--ta-canvas` | 16.47 | 16.54 | 18.72 | 18.58 |
| `--ta-ink-3` / `--ta-canvas` | 7.06 | 8.65 | 12.41 | 12.14 |
| `--ta-ink-4` / `--ta-canvas` | 5.23 | 5.97 | 9.11 | 8.65 |
| `--ta-accent` / `--ta-canvas` | 8.85 | 11.64 | 13.71 | 12.14 |
| `--ta-err` / `--ta-canvas` | 4.69 | 6.39 | 4.69 | 6.39 |
| `--ta-line-control` / `--ta-canvas` | 3.37 | 3.33 | 12.72 | 12.6 |
| `--ta-focus` / `--ta-canvas` | 5.45 | 9.95 | 9.13 | 13.9 |

## 3. Typography, Layout, Motion, and Glass

| Category | Tokens | Values |
| --- | --- | --- |
| Type scale | `--ta-text-{2xs,xs,sm,md,body,lg,xl,display}` | `11px / 12px / 13px / 14px / 15px / 17px / 22px / clamp(26px,4vw,32px)` |
| Spacing | `--ta-space-{1..6}` | `calc(4px * var(--ta-density)) / calc(8px * var(--ta-density)) / calc(12px * var(--ta-density)) / calc(16px * var(--ta-density)) / calc(24px * var(--ta-density)) / calc(32px * var(--ta-density))` |
| Radius | `--ta-radius-{sm,md,lg,xl,pill}` | `4px / 8px / 12px / 16px / 999px` |
| Font families | `--ta-font-sans`, `--ta-font-mono` | Geist and Geist Mono, with Inter and JetBrains Mono as fallbacks |
| Type styles | `--ta-type-{2xs,xs,sm,sm-strong,md,md-strong,title,code,code-block,code-block-sm}`, `--ta-type-prose{,-strong,-h1..h4,-table,-table-head}` | Full `font` shorthands: weight, size, line height and family |
| Elevation | `--ta-elevation-{0,1,2}`, `--ta-elevation-stroke-color` | In the flow / floating / modal; each level draws its own 0.5px stroke, rebindable per surface |
| Fixed-hue data | `--ta-file-type-*`, `--ta-chart-*`, `--ta-ansi-*` | File kinds, chart categories and terminal colours keep one hue in every palette |
| Focus & border | `--ta-ring-width`, `--ta-line-focus`, `--ta-line-4` | `2px`, `--ta-focus`, subtle neutral border (exempt from 3:1 control floor) |
| Motion | `--ta-dur-{fast,base,slow}`, `--ta-ease-{out,enter,exit,standard,pop}` | `100ms / 180ms / 280ms`; `--ta-ease-pop` is the only overshoot (docs/design/UI-Motion-Design.md) |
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
| Semantic `--ta-*` or component `--ta-{comp}-*` | Any `var(--dsw-*)` or `var(--ds-*)` outside the theme sheets, or `--ta-ref-*` directly in views | `--ta-*` is the official layer; the legacy names are aliases for external stylesheets. Enforced by `pnpm run lint:css` |
| Fixed scale `--ta-text-{2xs,xs,sm,md,body,lg,xl}` | Raw `11..22px` literals or `clamp()` in feature CSS | Prevents fractional px and density jitter |
| `--ta-radius-{sm,md,lg,xl,pill}` / component radius tokens | Ad-hoc `border-radius: 5px` / arbitrary px | Enforced by `pnpm run lint:css` |
| `transform` / `opacity` animations + `prefers-reduced-motion` guard | Animated `left`/`filter: blur()`/`box-shadow` | Avoids layout/repaint stalls |
| Palette contrast via `node docs/design/scripts/contrast.mjs current` | Unchecked custom hex literals (`#...`) | Enforced by `pnpm run lint:css` and contrast gate |

## 6. Public Tokens for Plugins

Plugins outside this repository may read these families; they keep their names and meaning across releases and follow every palette, including high contrast. Every other `--ta-*` name, every `--ta-ref-*` step and every component token is internal and may change.

| Family | Tokens |
| --- | --- |
| Surfaces | `--ta-canvas`, `--ta-surface-{1,2,3}`, `--ta-layer-{2,3}`, `--ta-overlay`, `--ta-hover`, `--ta-active` |
| Text | `--ta-ink`, `--ta-ink-{2,3,4}`, `--ta-on-ink`, `--ta-link` |
| Lines | `--ta-line-{1,2,3,4}`, `--ta-line-control` |
| Signal and state | `--ta-signal`, `--ta-signal-soft`, `--ta-focus`, `--ta-ok`, `--ta-warn`, `--ta-err` |
| Type | `--ta-font-sans`, `--ta-font-mono`, `--ta-text-*`, `--ta-type-*` |
| Shape and depth | `--ta-radius-{sm,md,lg,xl,pill}`, `--ta-elevation-{0,1,2}`, `--ta-space-{1..6}` |
| Motion | `--ta-dur-{fast,base,slow}`, `--ta-ease-{out,enter,exit,standard}` |
