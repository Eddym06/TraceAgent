#!/usr/bin/env node
/**
 * Generate or verify docs/design/TOKENS.md from traceagent-tokens.css,
 * traceagent-brand.css, and docs/design/scripts/contrast.mjs.
 *
 * Usage:
 *   node docs/design/scripts/gen-tokens-doc.mjs          # write docs/design/TOKENS.md
 *   node docs/design/scripts/gen-tokens-doc.mjs --check  # exit 1 if stale or >250 lines
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(import.meta.dirname, '../../..')
const TOKENS_CSS = resolve(ROOT, 'packages/client/ui-theme/src/styles/traceagent-tokens.css')
const BRAND_CSS = resolve(ROOT, 'packages/client/ui-theme/src/styles/traceagent-brand.css')
const CONTRAST_SCRIPT = resolve(ROOT, 'docs/design/scripts/contrast.mjs')
const OUT_FILE = resolve(ROOT, 'docs/design/TOKENS.md')
const MAX_LINES = 250

function extractBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'g')
  const map = new Map()
  for (const m of css.matchAll(re)) {
    for (const d of m[1].matchAll(/(--ta-[\w-]+)\s*:\s*([^;]+);/g)) {
      map.set(d[1], d[2].replace(/\s+/g, ' ').trim())
    }
  }
  return map
}

function resolveVar(val, layers) {
  let cur = val
  for (let i = 0; i < 6 && cur; i++) {
    const m = /^var\((--ta-[\w-]+)\)$/.exec(cur)
    if (!m) break
    let next
    for (const layer of layers) {
      if (layer.has(m[1])) {
        next = layer.get(m[1])
        break
      }
    }
    if (!next) break
    cur = next
  }
  return cur ?? '-'
}

function parseContrastTable() {
  const raw = execFileSync(process.execPath, [CONTRAST_SCRIPT, 'current'], { cwd: ROOT, encoding: 'utf8' })
  const rows = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('| current |')) continue
    const parts = line.split('|').map(s => s.trim()).slice(1, -1)
    if (parts.length >= 7) {
      const [, mode, fg, bg, min, ratio, ok] = parts
      rows.push({ mode, fg, bg, min, ratio, ok })
    }
  }
  return rows
}

export function generateTokensDoc() {
  const tokensCss = readFileSync(TOKENS_CSS, 'utf8')
  const brandCss = readFileSync(BRAND_CSS, 'utf8')

  const light = extractBlock(tokensCss, 'body')
  const dark = extractBlock(tokensCss, 'body[data-ds-dark-theme]')
  const hcLight = extractBlock(tokensCss, "body[data-ta-contrast='high']")
  const hcDark = extractBlock(tokensCss, "body[data-ds-dark-theme][data-ta-contrast='high']")
  const brand = extractBlock(brandCss, 'body')

  const ratioRows = parseContrastTable()
  const keyPairs = [
    ['--ta-ink', '--ta-canvas'],
    ['--ta-ink-3', '--ta-canvas'],
    ['--ta-ink-4', '--ta-canvas'],
    ['--ta-accent', '--ta-canvas'],
    ['--ta-err', '--ta-canvas'],
    ['--ta-line-control', '--ta-canvas'],
    ['--ta-focus', '--ta-canvas'],
  ]
  const ratioFor = (mode, fg, bg) => ratioRows.find(r => r.mode === mode && r.fg === fg && r.bg === bg)?.ratio ?? '-'

  const refCount = [...light.keys()].filter(k => k.startsWith('--ta-ref-')).length
  const colorRows = [
    '--ta-canvas', '--ta-surface-1', '--ta-surface-2', '--ta-surface-3', '--ta-overlay',
    '--ta-ink', '--ta-ink-2', '--ta-ink-3', '--ta-ink-4', '--ta-on-ink',
    '--ta-accent', '--ta-on-accent', '--ta-line-1', '--ta-line-3', '--ta-line-control', '--ta-focus',
    '--ta-ok', '--ta-warn-label', '--ta-err',
    '--ta-state-running', '--ta-state-waiting-text', '--ta-state-blocked-text', '--ta-state-done-text', '--ta-risk-low', '--ta-risk-medium-text', '--ta-risk-high-text',
  ]

  const lines = [
    '# TraceAgent Design Tokens ("Hilo")',
    '',
    `Generated from [traceagent-tokens.css](../../packages/client/ui-theme/src/styles/traceagent-tokens.css), [traceagent-brand.css](../../packages/client/ui-theme/src/styles/traceagent-brand.css), and [contrast.mjs](scripts/contrast.mjs). Regenerate with \`node docs/design/scripts/gen-tokens-doc.mjs\` and update machine-readable DTCG output with \`node docs/design/scripts/export-dtcg.mjs\`; machine-readable catalog: [hilo.tokens.json](../../tokens/hilo.tokens.json).`,
    '',
    '## 1. Three Token Layers',
    '',
    `1. **Reference palette (\`--ta-ref-*\`, ${refCount} tokens):** raw OKLCH ramps for \`neutral\`, \`graphite\`, \`teal\`, \`amber\`, \`red\`, and \`green\`; never use \`--ta-ref-*\` directly in feature CSS.`,
    '2. **Semantic tokens (`--ta-*`):** role-based surfaces, ink, lines, accent, status, risk, type scale, radii, spacing, and motion mapped cleanly across Light, Dark, HC Light, and HC Dark.',
    '3. **Component tokens (`--ta-{modal,menu,toast,switch,input,toolbar}-*`):** per-primitive geometry and surface aliases referencing semantic `--ta-*` tokens.',
    '',
    '## 2. Surfaces, Ink, Status, and Contrast',
    '',
    '| Token | Light | Dark | HC Light | HC Dark |',
    '| --- | --- | --- | --- | --- |',
  ]

  for (const name of colorRows) {
    const lv = resolveVar(light.get(name), [light])
    const dv = resolveVar(dark.get(name) ?? light.get(name), [dark, light])
    const hlv = resolveVar(hcLight.get(name) ?? light.get(name), [hcLight, light])
    const hdv = resolveVar(hcDark.get(name) ?? dark.get(name) ?? light.get(name), [hcDark, dark, light])
    lines.push(`| \`${name}\` | \`${lv}\` | \`${dv}\` | \`${hlv}\` | \`${hdv}\` |`)
  }

  lines.push(
    '',
    '| Pair (fg / bg) | Light | Dark | HC Light | HC Dark |',
    '| --- | --- | --- | --- | --- |',
  )
  for (const [fg, bg] of keyPairs) {
    lines.push(
      `| \`${fg}\` / \`${bg}\` | ${ratioFor('light', fg, bg)} | ${ratioFor('dark', fg, bg)} | ${ratioFor('highContrastLight', fg, bg)} | ${ratioFor('highContrastDark', fg, bg)} |`,
    )
  }

  lines.push(
    '',
    '## 3. Typography, Layout, Motion, and Glass',
    '',
    '| Category | Tokens | Values |',
    '| --- | --- | --- |',
    `| Type scale | \`--ta-text-{2xs,xs,sm,md,body,lg,xl,display}\` | \`11px / 12px / 13px / 14px / 15px / 17px / 22px / clamp(26px,4vw,32px)\` |`,
    `| Spacing | \`--ta-space-{1..6}\` | \`${['1', '2', '3', '4', '5', '6'].map(n => light.get(`--ta-space-${n}`)).join(' / ')}\` |`,
    `| Radius | \`--ta-radius-{sm,md,lg,xl,pill}\` | \`${['sm', 'md', 'lg', 'xl', 'pill'].map(n => light.get(`--ta-radius-${n}`)).join(' / ')}\` |`,
    `| Font families | \`--ta-font-sans\`, \`--ta-font-mono\` | Geist and Geist Mono, with Inter and JetBrains Mono as fallbacks |`,
    `| Type styles | \`--ta-type-{2xs,xs,sm,sm-strong,md,md-strong,title,code,code-block,code-block-sm}\`, \`--ta-type-prose{,-strong,-h1..h4,-table,-table-head}\` | Full \`font\` shorthands: weight, size, line height and family |`,
    `| Elevation | \`--ta-elevation-{0,1,2}\`, \`--ta-elevation-stroke-color\` | In the flow / floating / modal; each level draws its own 0.5px stroke, rebindable per surface |`,
    `| Fixed-hue data | \`--ta-file-type-*\`, \`--ta-chart-*\`, \`--ta-ansi-*\` | File kinds, chart categories and terminal colours keep one hue in every palette |`,
    `| Focus & border | \`--ta-ring-width\`, \`--ta-line-focus\`, \`--ta-line-4\` | \`${light.get('--ta-ring-width')}\`, \`--ta-focus\`, subtle neutral border (exempt from 3:1 control floor) |`,
    `| Motion | \`--ta-dur-{fast,base,slow}\`, \`--ta-ease-{out,enter,exit,standard,pop}\` | \`${light.get('--ta-dur-1')} / ${light.get('--ta-dur-2')} / ${light.get('--ta-dur-3')}\`; \`--ta-ease-pop\` is the only overshoot (docs/design/UI-Motion-Design.md) |`,
    `| Masks & glass | \`--ta-mask-blur\`, \`--ta-glass-bg\`, \`--ta-glass-blur\` | \`${brand.get('--ta-mask-blur')}\`, frosted floating overlay (\`--ta-layer-3\` tint); mobile bars stay opaque \`--ta-surface-2\` |`,
    '',
    '## 4. Component Tokens',
    '',
    '| Component | Tokens |',
    '| --- | --- |',
    '| Modal | `--ta-modal-radius` (`24px`), `--ta-modal-padding-x` (`24px`), `--ta-modal-bg` (`--ta-layer-2`) |',
    '| Menu | `--ta-menu-radius` (`20px`), `--ta-menu-padding` (`4px`), `--ta-menu-bg` (`--ta-layer-3`), `--ta-menu-item-height` (`40px`), `--ta-menu-item-radius` (`--ta-radius-md`) |',
    '| Toast | `--ta-toast-radius` (`--ta-radius-lg`), `--ta-toast-bg` (`--ta-ink-2`), `--ta-toast-fg` (`--ta-on-ink`) |',
    '| Switch | `--ta-switch-width` (`36px`), `--ta-switch-height` (`20px`), `--ta-switch-thumb-size` (`16px`), `--ta-switch-track-off` (`--ta-line-control`), `--ta-switch-track-on` (`--ta-ink`), `--ta-switch-thumb-bg` (`--ta-on-ink`) |',
    '| Input & Toolbar | `--ta-input-height` (`32px`), `--ta-input-radius` (`8px`), `--ta-input-bg` (`--ta-surface-1`), `--ta-input-border` (`--ta-line-control`), `--ta-input-border-focus` (`--ta-ink`), `--ta-toolbar-fill`, `--ta-toolbar-hover` |',
    '',
    '## 5. Authoring Rules ("Usa X, no Y")',
    '',
    '| Use | Never use | Reason |',
    '| --- | --- | --- |',
    '| Semantic `--ta-*` or component `--ta-{comp}-*` | Any `var(--dsw-*)` or `var(--ds-*)` outside the theme sheets, or `--ta-ref-*` directly in views | `--ta-*` is the official layer; the legacy names are aliases for external stylesheets. Enforced by `pnpm run lint:css` |',
    '| Fixed scale `--ta-text-{2xs,xs,sm,md,body,lg,xl}` | Raw `11..22px` literals or `clamp()` in feature CSS | Prevents fractional px and density jitter |',
    '| `--ta-radius-{sm,md,lg,xl,pill}` / component radius tokens | Ad-hoc `border-radius: 5px` / arbitrary px | Enforced by `pnpm run lint:css` |',
    '| `transform` / `opacity` animations + `prefers-reduced-motion` guard | Animated `left`/`filter: blur()`/`box-shadow` | Avoids layout/repaint stalls |',
    '| Palette contrast via `node docs/design/scripts/contrast.mjs current` | Unchecked custom hex literals (`#...`) | Enforced by `pnpm run lint:css` and contrast gate |',
    '',
    '## 6. Public Tokens for Plugins',
    '',
    'Plugins outside this repository may read these families; they keep their names and meaning across releases and follow every palette, including high contrast. Every other `--ta-*` name, every `--ta-ref-*` step and every component token is internal and may change.',
    '',
    '| Family | Tokens |',
    '| --- | --- |',
    '| Surfaces | `--ta-canvas`, `--ta-surface-{1,2,3}`, `--ta-layer-{2,3}`, `--ta-overlay`, `--ta-hover`, `--ta-active` |',
    '| Text | `--ta-ink`, `--ta-ink-{2,3,4}`, `--ta-on-ink`, `--ta-link` |',
    '| Lines | `--ta-line-{1,2,3,4}`, `--ta-line-control` |',
    '| Signal and state | `--ta-signal`, `--ta-signal-soft`, `--ta-focus`, `--ta-ok`, `--ta-warn`, `--ta-err` |',
    '| Type | `--ta-font-sans`, `--ta-font-mono`, `--ta-text-*`, `--ta-type-*` |',
    '| Shape and depth | `--ta-radius-{sm,md,lg,xl,pill}`, `--ta-elevation-{0,1,2}`, `--ta-space-{1..6}` |',
    '| Motion | `--ta-dur-{fast,base,slow}`, `--ta-ease-{out,enter,exit,standard}` |',
  )

  return lines.join('\n') + '\n'
}

// import.meta.main is undefined before Node 22.19, so the entry path is compared as well.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const generated = generateTokensDoc()
  const lineCount = generated.trimEnd().split('\n').length
  if (lineCount > MAX_LINES) {
    console.error(`TOKENS.md exceeds max lines (${lineCount} > ${MAX_LINES})`)
    process.exit(1)
  }
  if (check) {
    if (!existsSync(OUT_FILE)) {
      console.error('Missing docs/design/TOKENS.md — run node docs/design/scripts/gen-tokens-doc.mjs')
      process.exit(1)
    }
    const current = readFileSync(OUT_FILE, 'utf8')
    if (current !== generated) {
      console.error('docs/design/TOKENS.md is out of date — run node docs/design/scripts/gen-tokens-doc.mjs')
      process.exit(1)
    }
    console.log(`TOKENS.md ok (${lineCount} lines <= ${MAX_LINES})`)
  } else {
    writeFileSync(OUT_FILE, generated, 'utf8')
    console.log(`Wrote docs/design/TOKENS.md (${lineCount} lines <= ${MAX_LINES})`)
  }
}
