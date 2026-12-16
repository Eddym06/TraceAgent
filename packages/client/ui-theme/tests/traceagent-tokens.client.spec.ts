/**
 * Contract of the TraceAgent token sheet, asserted against the CSS text:
 * every inherited alias is redefined from the semantic layer, every semantic
 * variable a mapping uses is defined, and the palette meets WCAG contrast in
 * light, dark, and both high-contrast variants. Colours are converted from
 * OKLCH to sRGB here, so a palette edit that lowers contrast fails this spec.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const STYLES = new URL('../src/styles/', import.meta.url)
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, STYLES)), 'utf8')
const tokens = read('traceagent-tokens.css')
const platform = read('design-platform.css')

type Vars = Record<string, string>

/** Declarations of every top-level rule whose selector is exactly `selector`, later ones winning. */
function block(css: string, selector: string): Vars {
  const merged: Vars = {}
  const opener = `\n${selector} {`
  let from = css.indexOf(opener)
  if (from < 0) throw new Error(`no rule for ${selector}`)
  while (from >= 0) {
    const body = css.slice(css.indexOf('{', from) + 1, css.indexOf('\n}', from))
    for (const match of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) merged[match[1] as string] = (match[2] as string).trim()
    from = css.indexOf(opener, from + 1)
  }
  return merged
}

// Elevation is declared per element (`body, body *`), so its rules join the palettes they belong to.
const light = { ...block(tokens, 'body'), ...block(tokens, 'body,\nbody *') }
const dark = { ...light, ...block(tokens, 'body[data-ds-dark-theme]'), ...block(tokens, 'body[data-ds-dark-theme],\nbody[data-ds-dark-theme] *') }
const highLight = { ...light, ...block(tokens, "body[data-ta-contrast='high']") }
// Same cascade as the browser: the light high-contrast block also matches the dark body, then the dark one overrides it.
const highDark = { ...dark, ...block(tokens, "body[data-ta-contrast='high']"), ...block(tokens, "body[data-ds-dark-theme][data-ta-contrast='high']") }
const palettes = { light, dark, 'high contrast light': highLight, 'high contrast dark': highDark }

type Rgba = [number, number, number, number]

/** OKLCH (optionally with `/ alpha`) to linear sRGB, clamped to the gamut. */
function parseOklch(value: string, vars: Vars, depth = 0): Rgba {
  const reference = /^var\((--[\w-]+)\)$/.exec(value)
  if (reference !== null) {
    if (depth > 8) throw new Error(`reference loop at ${value}`)
    return parseOklch(vars[reference[1] as string] ?? '', vars, depth + 1)
  }
  const match = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(value)
  if (match === null) throw new Error(`not an oklch colour: ${value}`)
  const [lightness, chroma, hue] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const a = chroma * Math.cos(hue * Math.PI / 180)
  const b = chroma * Math.sin(hue * Math.PI / 180)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clamp = (x: number): number => Math.min(1, Math.max(0, x))
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    match[4] === undefined ? 1 : Number(match[4]),
  ]
}

const encodeSrgb = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const decodeSrgb = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)

/** `foreground` composited over an opaque `background`; browsers blend in gamma-encoded sRGB, so the channels are encoded first. */
function over(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground[3]
  return [0, 1, 2]
    .map(i => decodeSrgb(encodeSrgb(foreground[i] as number) * alpha + encodeSrgb(background[i] as number) * (1 - alpha)))
    .concat(1) as Rgba
}

const luminance = ([r, g, b]: Rgba): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
function contrast(foreground: string, background: string, vars: Vars): number {
  const back = parseOklch(background, vars)
  const front = over(parseOklch(foreground, vars), back)
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

describe('semantic layer', () => {
  it('redefines every alias the inherited palette defines, and only from the semantic layer', () => {
    const inherited = [...new Set([...platform.matchAll(/(--dsw-(?:alias|specific)-[\w-]+):/g)].map(match => match[1] as string))]
    const mapped = new Set(Object.keys(light).filter(name => name.startsWith('--dsw-')))
    expect(inherited.filter(name => !mapped.has(name))).toEqual([])
    for (const name of mapped) expect(inherited, `${name} is not an inherited alias`).toContain(name)
  })

  it('defines every semantic variable a mapping or a palette refers to', () => {
    const defined = new Set(Object.keys(light))
    const used = [...tokens.matchAll(/var\((--ta-[\w-]+)/g)].map(match => match[1] as string)
    expect([...new Set(used)].filter(name => !defined.has(name))).toEqual([])
  })

  it('gives dark and high-contrast palettes only names the light palette defines', () => {
    for (const [name, vars] of Object.entries(palettes)) {
      expect(Object.keys(vars).filter(key => !(key in light)), name).toEqual([])
    }
  })

  it('writes every colour as oklch, so a palette stays on one perceptual scale', () => {
    for (const [name, vars] of Object.entries(palettes)) {
      for (const [key, value] of Object.entries(vars)) {
        // The aurora is a stack of gradients whose stops are written as oklch; it is not one colour.
        if (!key.startsWith('--ta-') || /shadow|aurora|ring-width|density|space|row-height|text-|font-|type-|ease|dur-|motion-|radius-|elevation-/.test(key)) continue
        expect(() => parseOklch(value, vars), `${name} ${key}`).not.toThrow()
      }
    }
  })

  it('resolves every semantic --ta-* color through --ta-ref-* to the exact pre-refactor OKLCH value', () => {
    const literal = (raw: string, vars: Vars): Rgba => parseOklch(raw, vars)
    const refKeys = Object.keys(light).filter(key => key.startsWith('--ta-ref-'))
    expect(refKeys.length).toBeGreaterThan(0)
    for (const refKey of refKeys) {
      expect(tokens, `${refKey} is unused`).toContain(`var(${refKey})`)
    }
    const usedRefs = [...tokens.matchAll(/var\((--ta-ref-[\w-]+)\)/g)].map(match => match[1] as string)
    expect([...new Set(usedRefs)].filter(name => !(name in light))).toEqual([])

    const expectedLight: Record<string, string> = {
      '--ta-canvas': 'oklch(0.9672 0.0041 271.4)',
      '--ta-surface-1': 'oklch(1 0 0)',
      '--ta-surface-2': 'oklch(0.949 0.007 268.5)',
      '--ta-surface-3': 'oklch(0.9247 0.01 267.4)',
      '--ta-sunken': 'oklch(0.9425 0.0087 264.5)',
      '--ta-overlay': 'oklch(0.9151 0.0117 264.5)',
      '--ta-layer-2': 'oklch(1 0 0)',
      '--ta-layer-3': 'oklch(1 0 0)',
      '--ta-ink': 'oklch(0.2 0.025 265)',
      '--ta-ink-2': 'oklch(0.36 0.02 265)',
      '--ta-ink-3': 'oklch(0.44 0.016 265)',
      '--ta-ink-4': 'oklch(0.51 0.014 265)',
      '--ta-ink-5': 'oklch(0.84 0.01 265)',
      '--ta-ink-hover': 'oklch(0.32 0.025 265)',
      '--ta-on-ink': 'oklch(1 0 0)',
      '--ta-on-accent': 'oklch(1 0 0)',
      '--ta-on-err': 'oklch(1 0 0)',
      '--ta-accent': 'oklch(0.3871 0.0231 268.7)',
      '--ta-accent-hover': 'oklch(0.3134 0.0188 268.1)',
      '--ta-accent-strong': 'oklch(0.2889 0.0174 266.4)',
      '--ta-accent-soft': 'oklch(0.946 0.007 268.5)',
      '--ta-accent-soft-2': 'oklch(0.9128 0.0113 269.5)',
      '--ta-link': 'oklch(0.45 0.025 240)',
      '--ta-focus': 'oklch(0.5 0.012 255)',
      '--ta-focus-ring': 'oklch(0.5 0.012 255)',
      '--ta-ok': 'oklch(0.52 0.15 152)',
      '--ta-ok-2': 'oklch(0.72 0.15 152)',
      '--ta-ok-soft': 'oklch(0.955 0.04 152)',
      '--ta-warn': 'oklch(0.74 0.15 78)',
      '--ta-warn-2': 'oklch(0.8 0.14 80)',
      '--ta-warn-label': 'oklch(0.55 0.13 68)',
      '--ta-warn-soft': 'oklch(0.96 0.05 85)',
      '--ta-err': 'oklch(0.56 0.2 25)',
      '--ta-err-2': 'oklch(0.68 0.17 25)',
      '--ta-state-running': 'oklch(0.3871 0.0231 268.7)',
      '--ta-state-waiting-fill': 'oklch(0.615 0.14 72)',
      '--ta-state-waiting-text': 'oklch(0.5 0.11 68)',
      '--ta-state-waiting': 'oklch(0.5 0.11 68)',
      '--ta-state-blocked-fill': 'oklch(0.58 0.19 25)',
      '--ta-state-blocked-text': 'oklch(0.5 0.19 25)',
      '--ta-state-blocked': 'oklch(0.5 0.19 25)',
      '--ta-state-done-fill': 'oklch(0.59 0.13 155)',
      '--ta-state-done-text': 'oklch(0.5 0.12 155)',
      '--ta-state-done': 'oklch(0.5 0.12 155)',
      '--ta-state-failed-fill': 'oklch(0.58 0.19 25)',
      '--ta-state-failed-text': 'oklch(0.5 0.19 25)',
      '--ta-state-failed': 'oklch(0.5 0.19 25)',
      '--ta-state-reversible': 'oklch(0.3871 0.0231 268.7)',
      '--ta-risk-low': 'oklch(0.47 0.02 250)',
      '--ta-risk-medium-fill': 'oklch(0.615 0.14 72)',
      '--ta-risk-medium-text': 'oklch(0.5 0.11 68)',
      '--ta-risk-medium': 'oklch(0.5 0.11 68)',
      '--ta-risk-high-fill': 'oklch(0.58 0.19 25)',
      '--ta-risk-high-text': 'oklch(0.5 0.19 25)',
      '--ta-risk-high': 'oklch(0.5 0.19 25)',
      '--ta-toast': 'oklch(0.26 0.02 265)',
      '--ta-tooltip': 'oklch(0.24 0.02 265)',
    }
    const expectedDark: Record<string, string> = {
      ...expectedLight,
      '--ta-canvas': 'oklch(0.1869 0.0107 268.1)',
      '--ta-surface-1': 'oklch(0.2178 0.0145 266.9)',
      '--ta-surface-2': 'oklch(0.2519 0.0181 266.3)',
      '--ta-surface-3': 'oklch(0.289 0.0214 265.8)',
      '--ta-sunken': 'oklch(0.1681 0.009 264.3)',
      '--ta-overlay': 'oklch(0.3288 0.0245 265.6)',
      '--ta-layer-2': 'oklch(0.2519 0.0181 266.3)',
      '--ta-layer-3': 'oklch(0.289 0.0214 265.8)',
      '--ta-ink': 'oklch(0.96 0.006 265)',
      '--ta-ink-2': 'oklch(0.86 0.008 265)',
      '--ta-ink-3': 'oklch(0.76 0.012 265)',
      '--ta-ink-4': 'oklch(0.66 0.012 265)',
      '--ta-ink-5': 'oklch(0.36 0.012 265)',
      '--ta-ink-hover': 'oklch(0.88 0.008 265)',
      '--ta-on-ink': 'oklch(0.17 0.012 265)',
      '--ta-on-accent': 'oklch(0.17 0.012 265)',
      '--ta-on-err': 'oklch(0.17 0.012 265)',
      '--ta-accent': 'oklch(0.8471 0.0136 262.4)',
      '--ta-accent-hover': 'oklch(0.9181 0.0117 264.5)',
      '--ta-accent-strong': 'oklch(0.9608 0.0058 264.5)',
      '--ta-accent-soft': 'oklch(0.2726 0.0177 266.3)',
      '--ta-accent-soft-2': 'oklch(0.3174 0.0226 267.3)',
      '--ta-link': 'oklch(0.76 0.028 240)',
      '--ta-focus': 'oklch(0.8 0.014 255)',
      '--ta-focus-ring': 'oklch(0.8 0.014 255)',
      '--ta-ok': 'oklch(0.75 0.16 152)',
      '--ta-ok-2': 'oklch(0.8 0.15 152)',
      '--ta-ok-soft': 'oklch(0.28 0.05 152)',
      '--ta-warn': 'oklch(0.82 0.15 82)',
      '--ta-warn-2': 'oklch(0.85 0.13 84)',
      '--ta-warn-label': 'oklch(0.82 0.15 82)',
      '--ta-warn-soft': 'oklch(0.3 0.06 80)',
      '--ta-err': 'oklch(0.7 0.19 25)',
      '--ta-err-2': 'oklch(0.74 0.16 25)',
      '--ta-state-running': 'oklch(0.8471 0.0136 262.4)',
      '--ta-state-waiting-fill': 'oklch(0.8 0.14 78)',
      '--ta-state-waiting-text': 'oklch(0.8 0.14 78)',
      '--ta-state-waiting': 'oklch(0.8 0.14 78)',
      '--ta-state-blocked-fill': 'oklch(0.7 0.17 25)',
      '--ta-state-blocked-text': 'oklch(0.7 0.17 25)',
      '--ta-state-blocked': 'oklch(0.7 0.17 25)',
      '--ta-state-done-fill': 'oklch(0.74 0.14 155)',
      '--ta-state-done-text': 'oklch(0.74 0.14 155)',
      '--ta-state-done': 'oklch(0.74 0.14 155)',
      '--ta-state-failed-fill': 'oklch(0.7 0.17 25)',
      '--ta-state-failed-text': 'oklch(0.7 0.17 25)',
      '--ta-state-failed': 'oklch(0.7 0.17 25)',
      '--ta-state-reversible': 'oklch(0.8471 0.0136 262.4)',
      '--ta-risk-low': 'oklch(0.72 0.02 250)',
      '--ta-risk-medium-fill': 'oklch(0.8 0.14 78)',
      '--ta-risk-medium-text': 'oklch(0.8 0.14 78)',
      '--ta-risk-medium': 'oklch(0.8 0.14 78)',
      '--ta-risk-high-fill': 'oklch(0.7 0.17 25)',
      '--ta-risk-high-text': 'oklch(0.7 0.17 25)',
      '--ta-risk-high': 'oklch(0.7 0.17 25)',
      '--ta-toast': 'oklch(0.3 0.016 265)',
      '--ta-tooltip': 'oklch(0.32 0.016 265)',
    }
    const expectedHighLight: Record<string, string> = {
      ...expectedLight,
      '--ta-ink': 'oklch(0.1 0.02 265)',
      '--ta-ink-2': 'oklch(0.22 0.02 265)',
      '--ta-ink-3': 'oklch(0.3 0.02 265)',
      '--ta-ink-4': 'oklch(0.38 0.02 265)',
      '--ta-accent': 'oklch(0.27 0.016 265)',
      '--ta-accent-strong': 'oklch(0.1 0.02 265)',
      '--ta-link': 'oklch(0.1 0.02 265)',
      '--ta-focus': 'oklch(0.38 0.16 255)',
      '--ta-focus-ring': 'oklch(0.38 0.16 255)',
      '--ta-state-running': 'oklch(0.27 0.016 265)',
      '--ta-state-waiting-fill': 'oklch(0.4 0.1 68)',
      '--ta-state-waiting-text': 'oklch(0.4 0.1 68)',
      '--ta-state-waiting': 'oklch(0.4 0.1 68)',
      '--ta-state-blocked-fill': 'oklch(0.42 0.17 25)',
      '--ta-state-blocked-text': 'oklch(0.42 0.17 25)',
      '--ta-state-blocked': 'oklch(0.42 0.17 25)',
      '--ta-state-done-fill': 'oklch(0.38 0.11 155)',
      '--ta-state-done-text': 'oklch(0.38 0.11 155)',
      '--ta-state-done': 'oklch(0.38 0.11 155)',
      '--ta-state-failed-fill': 'oklch(0.42 0.17 25)',
      '--ta-state-failed-text': 'oklch(0.42 0.17 25)',
      '--ta-state-failed': 'oklch(0.42 0.17 25)',
      '--ta-state-reversible': 'oklch(0.27 0.016 265)',
      '--ta-risk-low': 'oklch(0.35 0.02 250)',
      '--ta-risk-medium-fill': 'oklch(0.4 0.1 68)',
      '--ta-risk-medium-text': 'oklch(0.4 0.1 68)',
      '--ta-risk-medium': 'oklch(0.4 0.1 68)',
      '--ta-risk-high-fill': 'oklch(0.42 0.17 25)',
      '--ta-risk-high-text': 'oklch(0.42 0.17 25)',
      '--ta-risk-high': 'oklch(0.42 0.17 25)',
    }
    const expectedHighDark: Record<string, string> = {
      ...expectedDark,
      '--ta-ink': 'oklch(1 0 0)',
      '--ta-ink-2': 'oklch(0.93 0.004 265)',
      '--ta-ink-3': 'oklch(0.86 0.006 265)',
      '--ta-ink-4': 'oklch(0.76 0.008 265)',
      '--ta-accent': 'oklch(0.86 0.006 265)',
      '--ta-accent-strong': 'oklch(1 0 0)',
      '--ta-link': 'oklch(1 0 0)',
      '--ta-focus': 'oklch(0.9 0.14 100)',
      '--ta-focus-ring': 'oklch(0.9 0.14 100)',
      '--ta-state-running': 'oklch(0.86 0.006 265)',
      '--ta-state-waiting-fill': 'oklch(0.9 0.14 85)',
      '--ta-state-waiting-text': 'oklch(0.9 0.14 85)',
      '--ta-state-waiting': 'oklch(0.9 0.14 85)',
      '--ta-state-blocked-fill': 'oklch(0.8 0.17 25)',
      '--ta-state-blocked-text': 'oklch(0.8 0.17 25)',
      '--ta-state-blocked': 'oklch(0.8 0.17 25)',
      '--ta-state-done-fill': 'oklch(0.86 0.15 155)',
      '--ta-state-done-text': 'oklch(0.86 0.15 155)',
      '--ta-state-done': 'oklch(0.86 0.15 155)',
      '--ta-state-failed-fill': 'oklch(0.8 0.17 25)',
      '--ta-state-failed-text': 'oklch(0.8 0.17 25)',
      '--ta-state-failed': 'oklch(0.8 0.17 25)',
      '--ta-state-reversible': 'oklch(0.86 0.006 265)',
      '--ta-risk-low': 'oklch(0.85 0.02 250)',
      '--ta-risk-medium-fill': 'oklch(0.9 0.14 85)',
      '--ta-risk-medium-text': 'oklch(0.9 0.14 85)',
      '--ta-risk-medium': 'oklch(0.9 0.14 85)',
      '--ta-risk-high-fill': 'oklch(0.8 0.17 25)',
      '--ta-risk-high-text': 'oklch(0.8 0.17 25)',
      '--ta-risk-high': 'oklch(0.8 0.17 25)',
    }

    const expectedModes: Record<string, Record<string, string>> = {
      light: expectedLight,
      dark: expectedDark,
      'high contrast light': expectedHighLight,
      'high contrast dark': expectedHighDark,
    }
    for (const [mode, vars] of Object.entries(palettes)) {
      for (const [key, rawExpected] of Object.entries(expectedModes[mode]!)) {
        expect(parseOklch(vars[key] ?? '', vars), `${mode} ${key}`).toEqual(literal(rawExpected, vars))
      }
    }
  })
})

describe('contrast', () => {
  const surfaces = ['--ta-canvas', '--ta-surface-1', '--ta-surface-2', '--ta-surface-3']

  it.each(Object.entries(palettes))('keeps body text at 4.5:1 or better on every surface (%s)', (_name, vars) => {
    for (const surface of surfaces) {
      for (const ink of ['--ta-ink', '--ta-ink-2', '--ta-ink-3']) {
        expect(contrast(`var(${ink})`, `var(${surface})`, vars), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(Object.entries(palettes))('keeps captions and the accent at 4.5:1 and the focus ring at 3:1 (%s)', (_name, vars) => {
    for (const surface of surfaces) {
      expect(contrast('var(--ta-ink-4)', `var(${surface})`, vars), `caption on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast('var(--ta-accent)', `var(${surface})`, vars), `accent on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast('var(--ta-focus)', `var(${surface})`, vars), `focus ring on ${surface}`).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(Object.entries(palettes))('keeps control borders at 3:1 on every surface (%s)', (_name, vars) => {
    for (const surface of surfaces) {
      expect(contrast('var(--ta-line-control)', `var(${surface})`, vars), `control border on ${surface}`).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(Object.entries(palettes))('keeps links and status text at 4.5:1 on the base surfaces (%s)', (_name, vars) => {
    for (const surface of ['--ta-canvas', '--ta-surface-1']) {
      for (const text of ['--ta-accent-strong', '--ta-err', '--ta-warn-label', '--ta-ok', '--ta-link']) {
        expect(contrast(`var(${text})`, `var(${surface})`, vars), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(Object.entries(palettes))('keeps text on solid accent and error fills at 4.5:1 (%s)', (_name, vars) => {
    expect(contrast('var(--ta-on-accent)', 'var(--ta-accent)', vars)).toBeGreaterThanOrEqual(4.5)
    expect(contrast('var(--ta-on-err)', 'var(--ta-err)', vars)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(Object.entries(palettes))('keeps text on the ink-filled primary button at 7:1 (%s)', (_name, vars) => {
    expect(contrast('var(--ta-on-ink)', 'var(--ta-ink)', vars)).toBeGreaterThanOrEqual(7)
  })

  it.each(['high contrast light', 'high contrast dark'] as const)('reaches 7:1 for body text and 3:1 for borders in %s', (name) => {
    const vars = palettes[name]
    for (const surface of ['--ta-canvas', '--ta-surface-1']) {
      for (const ink of ['--ta-ink', '--ta-ink-2', '--ta-ink-3']) {
        expect(contrast(`var(${ink})`, `var(${surface})`, vars), `${ink} on ${surface}`).toBeGreaterThanOrEqual(7)
      }
      expect(contrast('var(--ta-line-3)', `var(${surface})`, vars), `border on ${surface}`).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(Object.entries(palettes))('keeps Hilo agentic state and risk text at 4.5:1 and fills at 3:1 (%s)', (_name, vars) => {
    const textTokens = [
      '--ta-state-running',
      '--ta-state-waiting-text',
      '--ta-state-waiting',
      '--ta-state-blocked-text',
      '--ta-state-blocked',
      '--ta-state-done-text',
      '--ta-state-done',
      '--ta-state-failed-text',
      '--ta-state-failed',
      '--ta-state-reversible',
      '--ta-risk-low',
      '--ta-risk-medium-text',
      '--ta-risk-medium',
      '--ta-risk-high-text',
      '--ta-risk-high',
    ]
    const fillTokens = [
      '--ta-state-waiting-fill',
      '--ta-state-blocked-fill',
      '--ta-state-done-fill',
      '--ta-state-failed-fill',
      '--ta-risk-medium-fill',
      '--ta-risk-high-fill',
    ]
    for (const surface of surfaces) {
      for (const token of textTokens) {
        expect(contrast(`var(${token})`, `var(${surface})`, vars), `${token} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
      for (const token of fillTokens) {
        expect(contrast(`var(${token})`, `var(${surface})`, vars), `${token} on ${surface}`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('keeps separate light-mode fill and text tokens for amber and carmine states', () => {
    expect(light['--ta-state-waiting-fill']).not.toBe(light['--ta-state-waiting-text'])
    expect(light['--ta-state-failed-fill']).not.toBe(light['--ta-state-failed-text'])
    expect(light['--ta-state-blocked-fill']).not.toBe(light['--ta-state-blocked-text'])
  })
})

describe('motion and focus', () => {
  it('zeroes the motion tokens and animations when the user prefers reduced motion', () => {
    const reduced = tokens.slice(tokens.indexOf('@media (prefers-reduced-motion: reduce)'))
    for (const token of [
      '--ta-dur-1', '--ta-dur-2', '--ta-dur-3', '--ta-dur-4',
      '--ta-motion-fast', '--ta-motion-confirm', '--ta-motion-fade',
      '--ta-motion-expand', '--ta-motion-slow', '--ta-motion-pulse',
    ]) {
      expect(reduced).toContain(`${token}: 0ms`)
    }
    expect(reduced).toContain('animation-duration: 0.01ms !important')
    expect(reduced).toContain('transition-duration: 0.01ms !important')
  })

  it('exposes unified motion, radii, and elevation scales alongside legacy duration tokens', () => {
    for (const token of [
      '--ta-dur-1', '--ta-dur-2', '--ta-dur-3', '--ta-dur-4',
      '--ta-motion-fast', '--ta-motion-confirm', '--ta-motion-fade',
      '--ta-motion-expand', '--ta-motion-slow', '--ta-motion-pulse',
      '--ta-ease-standard', '--ta-ease-enter', '--ta-ease-exit',
      '--ta-radius-sm', '--ta-radius-md', '--ta-radius-lg', '--ta-radius-pill',
      '--ta-elevation-0', '--ta-elevation-1', '--ta-elevation-2',
    ]) {
      expect(light[token], token).toBeDefined()
    }
    expect(dark['--ta-elevation-1']).toBeDefined()
    expect(dark['--ta-elevation-2']).toBeDefined()
  })

  it('defines the fixed 11..22px Hilo type scale', () => {
    expect(light['--ta-text-2xs']).toBe('11px')
    expect(light['--ta-text-xs']).toBe('12px')
    expect(light['--ta-text-sm']).toBe('13px')
    expect(light['--ta-text-md']).toBe('14px')
    expect(light['--ta-text-body']).toBe('15px')
    expect(light['--ta-text-lg']).toBe('17px')
    expect(light['--ta-text-xl']).toBe('22px')
  })

  it('draws a visible focus ring for keyboard focus', () => {
    expect(tokens).toMatch(/:focus-visible\s*\{[^}]*outline:\s*var\(--ta-ring-width\)\s+solid\s+var\(--ta-focus-ring\)/)
    expect(tokens).toMatch(/--ta-focus-ring:\s*var\(--ta-focus\)/)
  })

  it('leaves the focus ring to the token sheet: the brand sheet neither redefines it nor fixes its width', () => {
    const brand = read('traceagent-brand.css')
    expect(brand).not.toMatch(/--ta-focus-ring\s*:/)
    expect(brand).not.toMatch(/:focus-visible\s*\{[^}]*outline:\s*\d/)
  })

  it('follows the operating system contrast preference unless the user forced normal contrast', () => {
    expect(tokens).toContain('@media (prefers-contrast: more)')
    expect(tokens).toContain("body:not([data-ta-contrast='normal'])")
  })

  it('offers three densities that scale one multiplier', () => {
    expect(light['--ta-density']).toBe('1')
    expect(tokens).toContain("body[data-ta-density='compact'] { --ta-density: 0.85; }")
    expect(tokens).toContain("body[data-ta-density='spacious'] { --ta-density: 1.15; }")
  })
})
