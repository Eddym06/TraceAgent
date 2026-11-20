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

const light = block(tokens, 'body')
const dark = { ...light, ...block(tokens, 'body[data-ds-dark-theme]') }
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
        if (!key.startsWith('--ta-') || /shadow|aurora|ring-width|density|space|row-height|text-|font-|ease|dur-|motion-|radius-|elevation-/.test(key)) continue
        expect(() => parseOklch(value, vars), `${name} ${key}`).not.toThrow()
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
