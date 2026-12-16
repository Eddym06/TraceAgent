#!/usr/bin/env node
/**
 * WCAG 2.x contrast report for TraceAgent color tokens. No dependencies.
 *
 *   node docs/design/scripts/contrast.mjs            candidate palette (identity doc) + current tokens
 *   node docs/design/scripts/contrast.mjs current    only the tokens in traceagent-tokens.css
 *   node docs/design/scripts/contrast.mjs candidate  only the candidate palette
 *   node docs/design/scripts/contrast.mjs --json     machine-readable output
 *
 * It only reads `packages/client/ui-theme/src/styles/traceagent-tokens.css`.
 * Translucent colors are composited over the background in gamma-encoded sRGB
 * (as CSS does) before the ratio is computed. Exit code 1 when a checked pair
 * misses its minimum.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const TOKENS = resolve(here, '../../../packages/client/ui-theme/src/styles/traceagent-tokens.css')

const enc = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const dec = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** OKLCH (L 0..1, C, h degrees) to linear sRGB, clipped to gamut. */
function toLinear([L, C, h]) {
  const a = C * Math.cos((h * Math.PI) / 180)
  const b = C * Math.sin((h * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(v => Math.min(1, Math.max(0, v)))
}
const over = (fg, alpha, bg) => fg.map((v, i) => dec(enc(v) * alpha + enc(bg[i]) * (1 - alpha)))
const lum = r => 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2]
const ratio = (a, b) => {
  const x = lum(a)
  const y = lum(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Resolve `{ c: [L,C,h], a }` against a background into opaque linear RGB. */
const solid = (color, bg) => over(toLinear(color.c), color.a ?? 1, bg)

// ---- Candidate palette (identity document, part A) ------------------------
const c = (L, C, h, a) => ({ c: [L, C, h], a })
const CANDIDATE = {
  light: {
    canvas: c(0.985, 0.005, 90), surface: c(1, 0, 0), ink: c(0.21, 0.02, 255), ink2: c(0.4, 0.018, 255),
    ink3: c(0.48, 0.015, 255), ink4: c(0.62, 0.012, 255), accent: c(0.52, 0.125, 195), onAccent: c(1, 0, 0),
    link: c(0.5, 0.17, 272), needsFill: c(0.64, 0.14, 72), needsText: c(0.5, 0.11, 68),
    failed: c(0.55, 0.19, 25), verifiedFill: c(0.62, 0.13, 155), verifiedText: c(0.5, 0.12, 155),
    neutral: c(0.5, 0.02, 250), lineControl: c(0.21, 0.02, 255, 0.5), focus: c(0.5, 0.14, 200),
  },
  dark: {
    canvas: c(0.16, 0.008, 255), surface: c(0.2, 0.01, 255), ink: c(0.96, 0.006, 255), ink2: c(0.8, 0.01, 255),
    ink3: c(0.71, 0.012, 255), ink4: c(0.56, 0.012, 255), accent: c(0.78, 0.12, 195), onAccent: c(0.16, 0.008, 255),
    link: c(0.8, 0.11, 275), needsFill: c(0.8, 0.14, 78), needsText: c(0.8, 0.14, 78),
    failed: c(0.7, 0.17, 25), verifiedFill: c(0.74, 0.14, 155), verifiedText: c(0.74, 0.14, 155),
    neutral: c(0.72, 0.02, 250), lineControl: c(1, 0, 0, 0.36), focus: c(0.82, 0.12, 195),
  },
  highContrastLight: {
    canvas: c(0.985, 0.005, 90), surface: c(1, 0, 0), ink: c(0.1, 0.02, 255), ink2: c(0.22, 0.02, 255),
    ink3: c(0.3, 0.02, 255), ink4: c(0.38, 0.02, 255), accent: c(0.42, 0.14, 200), onAccent: c(1, 0, 0),
    link: c(0.36, 0.17, 272), needsFill: c(0.4, 0.1, 68), needsText: c(0.4, 0.1, 68),
    failed: c(0.42, 0.17, 25), verifiedFill: c(0.38, 0.11, 155), verifiedText: c(0.38, 0.11, 155),
    neutral: c(0.35, 0.02, 250), lineControl: c(0.2, 0.03, 255, 0.9), focus: c(0.38, 0.16, 255),
  },
  highContrastDark: {
    canvas: c(0.12, 0.008, 255), surface: c(0.16, 0.008, 255), ink: c(1, 0, 0), ink2: c(0.93, 0.004, 255),
    ink3: c(0.86, 0.006, 255), ink4: c(0.76, 0.008, 255), accent: c(0.88, 0.12, 195), onAccent: c(0.12, 0.008, 255),
    link: c(0.88, 0.1, 275), needsFill: c(0.9, 0.14, 85), needsText: c(0.9, 0.14, 85),
    failed: c(0.8, 0.17, 25), verifiedFill: c(0.86, 0.15, 155), verifiedText: c(0.86, 0.15, 155),
    neutral: c(0.85, 0.02, 250), lineControl: c(1, 0, 0, 0.82), focus: c(0.9, 0.14, 100),
  },
}

/** [foreground, background, minimum ratio, what the pair is] */
const CANDIDATE_PAIRS = [
  ['ink', 'canvas', 4.5, 'texto principal'], ['ink', 'surface', 4.5, 'texto principal / superficie'],
  ['ink2', 'canvas', 4.5, 'texto secundario'], ['ink3', 'canvas', 4.5, 'texto terciario (mínimo)'],
  ['ink3', 'surface', 4.5, 'texto terciario / superficie'],
  ['accent', 'canvas', 4.5, 'acento como texto/enlace'], ['accent', 'surface', 4.5, 'acento / superficie'],
  ['onAccent', 'accent', 4.5, 'texto sobre botón de acento'], ['link', 'canvas', 4.5, 'enlace/ruta'],
  ['needsText', 'canvas', 4.5, 'needs-you como texto'], ['failed', 'canvas', 4.5, 'failed como texto'],
  ['verifiedText', 'canvas', 4.5, 'verified como texto'], ['neutral', 'canvas', 4.5, 'paused/neutral como texto'],
  ['needsFill', 'canvas', 3, 'needs-you como punto/borde'], ['verifiedFill', 'canvas', 3, 'verified como punto/borde'],
  ['lineControl', 'canvas', 3, 'borde de control / canvas'], ['lineControl', 'surface', 3, 'borde de control / superficie'],
  ['focus', 'canvas', 3, 'anillo de foco / canvas'], ['focus', 'surface', 3, 'anillo de foco / superficie'],
  ['ink4', 'canvas', 3, 'solo disabled/decoración (no texto)'],
]

// ---- Current tokens parsed from traceagent-tokens.css ---------------------
function parseBlocks(css) {
  const blocks = new Map()
  for (const m of css.matchAll(/(^|\n)(body[^{@]*?)\s*\{([^}]*)\}/g)) {
    const sel = m[2].trim()
    const vars = blocks.get(sel) ?? {}
    for (const d of m[3].matchAll(/(--ta-[\w-]+):\s*([^;]+);/g)) {
      const val = d[2].trim()
      const oklch = /^oklch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(val)
      if (oklch !== null) {
        vars[d[1]] = c(Number(oklch[1]), Number(oklch[2]), Number(oklch[3]), oklch[4] === undefined ? undefined : Number(oklch[4]))
      } else {
        const ref = /^var\((--ta-[\w-]+)\)$/.exec(val)
        if (ref !== null) vars[d[1]] = ref[1]
      }
    }
    blocks.set(sel, vars)
  }
  return blocks
}

function resolveVars(raw) {
  const resolved = {}
  const visit = (key, depth = 0) => {
    if (depth > 8) return undefined
    const v = raw[key]
    if (v === undefined) return undefined
    if (typeof v === 'string') return visit(v, depth + 1)
    return v
  }
  for (const key of Object.keys(raw)) {
    const color = visit(key)
    if (color !== undefined) resolved[key] = color
  }
  return resolved
}

function currentModes() {
  const b = parseBlocks(readFileSync(TOKENS, 'utf8'))
  const light = b.get('body') ?? {}
  const dark = { ...light, ...b.get('body[data-ds-dark-theme]') }
  const hcl = { ...light, ...b.get("body[data-ta-contrast='high']") }
  const hcd = { ...dark, ...b.get("body[data-ta-contrast='high']"), ...b.get("body[data-ds-dark-theme][data-ta-contrast='high']") }
  return {
    light: resolveVars(light),
    dark: resolveVars(dark),
    highContrastLight: resolveVars(hcl),
    highContrastDark: resolveVars(hcd),
  }
}

const CURRENT_PAIRS = [
  ['--ta-ink', '--ta-canvas', 4.5], ['--ta-ink-2', '--ta-canvas', 4.5], ['--ta-ink-3', '--ta-canvas', 4.5],
  ['--ta-ink-4', '--ta-canvas', 4.5], ['--ta-accent', '--ta-canvas', 4.5], ['--ta-accent', '--ta-surface-1', 4.5],
  ['--ta-link', '--ta-canvas', 4.5], ['--ta-ok', '--ta-canvas', 4.5], ['--ta-warn-label', '--ta-canvas', 4.5],
  ['--ta-err', '--ta-canvas', 4.5], ['--ta-focus', '--ta-canvas', 3], ['--ta-focus', '--ta-surface-1', 3],
  // The faintest text step must hold on every surface it can sit on, not only the canvas.
  ['--ta-ink-4', '--ta-surface-1', 4.5], ['--ta-ink-4', '--ta-surface-2', 4.5], ['--ta-ink-4', '--ta-surface-3', 4.5],
  ['--ta-link', '--ta-surface-1', 4.5], ['--ta-link', '--ta-surface-2', 4.5], ['--ta-on-tooltip', '--ta-tooltip', 4.5],
  ['--ta-signal', '--ta-canvas', 3], ['--ta-signal', '--ta-surface-1', 3], ['--ta-signal', '--ta-surface-2', 3],
  ['--ta-line-4', '--ta-canvas', 3], ['--ta-line-control', '--ta-canvas', 3], ['--ta-line-control', '--ta-surface-1', 3], ['--ta-line-control', '--ta-surface-2', 3], ['--ta-line-control', '--ta-surface-3', 3],
  ['--ta-state-running', '--ta-canvas', 4.5], ['--ta-state-running', '--ta-surface-1', 4.5],
  ['--ta-state-waiting-fill', '--ta-canvas', 3], ['--ta-state-waiting-fill', '--ta-surface-1', 3],
  ['--ta-state-waiting-text', '--ta-canvas', 4.5], ['--ta-state-waiting-text', '--ta-surface-1', 4.5],
  ['--ta-state-waiting', '--ta-canvas', 4.5],
  ['--ta-state-blocked-fill', '--ta-canvas', 3], ['--ta-state-blocked-fill', '--ta-surface-1', 3],
  ['--ta-state-blocked-text', '--ta-canvas', 4.5], ['--ta-state-blocked-text', '--ta-surface-1', 4.5],
  ['--ta-state-blocked', '--ta-canvas', 4.5],
  ['--ta-state-done-fill', '--ta-canvas', 3], ['--ta-state-done-fill', '--ta-surface-1', 3],
  ['--ta-state-done-text', '--ta-canvas', 4.5], ['--ta-state-done-text', '--ta-surface-1', 4.5],
  ['--ta-state-done', '--ta-canvas', 4.5],
  ['--ta-state-failed-fill', '--ta-canvas', 3], ['--ta-state-failed-fill', '--ta-surface-1', 3],
  ['--ta-state-failed-text', '--ta-canvas', 4.5], ['--ta-state-failed-text', '--ta-surface-1', 4.5],
  ['--ta-state-failed', '--ta-canvas', 4.5],
  ['--ta-state-reversible', '--ta-canvas', 4.5], ['--ta-state-reversible', '--ta-surface-1', 4.5],
  ['--ta-risk-low', '--ta-canvas', 4.5], ['--ta-risk-low', '--ta-surface-1', 4.5],
  ['--ta-risk-medium-fill', '--ta-canvas', 3], ['--ta-risk-medium-text', '--ta-canvas', 4.5], ['--ta-risk-medium', '--ta-canvas', 4.5],
  ['--ta-risk-high-fill', '--ta-canvas', 3], ['--ta-risk-high-text', '--ta-canvas', 4.5], ['--ta-risk-high', '--ta-canvas', 4.5],
]

function report(title, modes, pairs, label) {
  const rows = []
  for (const [mode, t] of Object.entries(modes)) {
    for (const p of pairs) {
      const [fg, bg, min, note] = p
      if (!t[fg] || !t[bg]) continue
      const bgRgb = solid(t[bg], [1, 1, 1])
      const r = ratio(solid(t[fg], bgRgb), bgRgb)
      rows.push({ set: title, mode, fg: label(fg), bg: label(bg), min, ratio: Number(r.toFixed(2)), pass: r >= min, note: note ?? '' })
    }
  }
  return rows
}

const arg = process.argv[2]
const rows = []
if (arg !== 'current') rows.push(...report('candidate', CANDIDATE, CANDIDATE_PAIRS, x => x))
if (arg !== 'candidate') rows.push(...report('current', currentModes(), CURRENT_PAIRS, x => x))

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  console.log('| set | mode | fg | bg | min | ratio | ok | note |\n| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const r of rows) console.log(`| ${r.set} | ${r.mode} | ${r.fg} | ${r.bg} | ${r.min} | ${r.ratio} | ${r.pass ? 'ok' : 'FALLA'} | ${r.note} |`)
}
process.exitCode = rows.some(
  r => !r.pass && (r.set === 'candidate' || r.fg.startsWith('--ta-state-') || r.fg.startsWith('--ta-risk-')),
) ? 1 : 0
