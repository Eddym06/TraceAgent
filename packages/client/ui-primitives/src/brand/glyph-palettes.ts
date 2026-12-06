/**
 * Colour recipes for the glyph. A palette says how the artwork is tinted, what
 * colour the flat variant, the luminous head and the beam take on a dark or a
 * light surface, and which surface the app icon sits on. Palettes are data in a
 * registry: add one with {@link registerGlyphPalette} and name it in a prop or in
 * the `data-ta-glyph-palette` attribute of `<body>`; no component changes.
 */

/** Which surface the glyph sits on. */
export type GlyphTone = 'dark' | 'light'

/** Three colours of a gradient laid across the glyph, top-left to bottom-right. */
export type GlyphGradient = readonly [string, string, string]

/** Per-channel lookup tables (evenly spaced stops, 0 to 1) applied to the artwork's luminance. */
export interface GlyphToneMap {
  readonly r: readonly number[]
  readonly g: readonly number[]
  readonly b: readonly number[]
}

/** One colour recipe. */
export interface GlyphPalette {
  /** Display name for settings and docs. */
  readonly label: string
  /** Retints the shaded artwork; `null` keeps the artwork's own colours. */
  readonly toneMap: GlyphToneMap | null
  /** Fill of the flat variant (the variant used at small sizes and on light surfaces). */
  readonly flat: Readonly<Record<GlyphTone, GlyphGradient>>
  /** Mid and edge colour of the luminous head's radial glow. */
  readonly head: Readonly<Record<GlyphTone, readonly [mid: string, edge: string]>>
  /** Colour of the beam's light. */
  readonly beam: Readonly<Record<GlyphTone, string>>
  /** Background of the app icon tile that carries the glyph. */
  readonly surface: string
}

/** Name of a registered palette. */
export type GlyphPaletteName = string

/** Palette used on a dark surface when neither a prop nor `<body data-ta-glyph-palette>` names one. */
export const DEFAULT_GLYPH_PALETTE: GlyphPaletteName = 'neutral'

/**
 * Palette each surface tone falls back to: graphite and platinum read well on dark,
 * while the colourful original contrasts better on light.
 */
export const DEFAULT_GLYPH_PALETTES: Readonly<Record<GlyphTone, GlyphPaletteName>> = {
  dark: DEFAULT_GLYPH_PALETTE,
  light: 'obsidian-ink',
}

const registry = new Map<GlyphPaletteName, GlyphPalette>()

/**
 * Register a palette, replacing any with the same name.
 * @param name - the name to use in props and in `data-ta-glyph-palette`.
 * @param palette - the recipe.
 */
export function registerGlyphPalette(name: GlyphPaletteName, palette: GlyphPalette): void {
  registry.set(name, palette)
}

/**
 * Look a palette up.
 * @param name - a registered name; an unknown or missing one falls back to the surface's default.
 * @param tone - the surface the palette is for; picks the fallback.
 * @returns the palette (never undefined: the built-ins cannot be removed).
 */
export function getGlyphPalette(name?: GlyphPaletteName | null, tone: GlyphTone = 'dark'): GlyphPalette {
  return (name ? registry.get(name) : undefined) ?? registry.get(DEFAULT_GLYPH_PALETTES[tone]) as GlyphPalette
}

/**
 * Names of every registered palette.
 * @returns the names in registration order.
 */
export function glyphPaletteNames(): readonly GlyphPaletteName[] {
  return [...registry.keys()]
}

registerGlyphPalette('original', {
  label: 'Original',
  toneMap: null,
  flat: {
    dark: ['#1fd1ff', '#2f7bff', '#8b45ff'],
    light: ['#0aa5cf', '#1d5fd8', '#6a2fd6'],
  },
  head: {
    dark: ['#9fe9ff', '#3a8bff'],
    light: ['#5fb7ff', '#1d6fd8'],
  },
  beam: { dark: '#d6f3ff', light: '#1d6fd8' },
  surface: '#00040d',
})

registerGlyphPalette('neutral', {
  label: 'Graphite',
  // Keeps the artwork's own shading (luminance) and moves it to graphite and platinum.
  toneMap: {
    r: [0.047, 0.17, 0.45, 0.76, 0.92, 1],
    g: [0.051, 0.19, 0.48, 0.77, 0.85, 0.95],
    b: [0.059, 0.22, 0.53, 0.78, 0.72, 0.84],
  },
  flat: {
    dark: ['#f7f4ee', '#d6d3cc', '#a3a09a'],
    light: ['#2b2c2e', '#55565a', '#85868a'],
  },
  head: {
    dark: ['#f1dcb4', '#d9b77e'],
    light: ['#cfb27e', '#7a6232'],
  },
  beam: { dark: '#fff3df', light: '#7a6232' },
  surface: '#0c0d0f',
})

registerGlyphPalette('obsidian-ink', {
  label: 'Obsidian Ink',
  toneMap: {
    r: [0.037, 0.067, 0.216, 0.318, 0.420, 0.470],
    g: [0.052, 0.094, 0.255, 0.351, 0.447, 0.501],
    b: [0.084, 0.153, 0.318, 0.410, 0.502, 0.562],
  },
  flat: {
    dark: ['#f7f4ee', '#d6d3cc', '#a3a09a'],
    light: ['#111827', '#374151', '#6b7280'],
  },
  head: {
    dark: ['#f1dcb4', '#d9b77e'],
    light: ['#4b5563', '#111827'],
  },
  beam: { dark: '#fff3df', light: '#111827' },
  surface: '#ffffff',
})
