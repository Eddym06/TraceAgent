/**
 * What the glyph reads from the page: the surface tone (the theme presenter marks
 * `<body data-ds-dark-theme>`), the palette an app or user picked
 * (`<body data-ta-glyph-palette="…">`) and the reduced-motion preference. Both
 * body attributes share one `MutationObserver`; components subscribe through
 * `useSyncExternalStore`, so a theme switch re-tints every glyph without a prop.
 */
import { useSyncExternalStore } from 'react'
import type { GlyphPaletteName, GlyphTone } from './glyph-palettes.ts'

const DARK_ATTRIBUTE = 'data-ds-dark-theme'
const PALETTE_ATTRIBUTE = 'data-ta-glyph-palette'
const SEPARATOR = '|'

const listeners = new Set<() => void>()
let observer: MutationObserver | undefined

function readBody(): string {
  const tone = document.body.hasAttribute(DARK_ATTRIBUTE) ? 'dark' : 'light'
  return `${tone}${SEPARATOR}${document.body.getAttribute(PALETTE_ATTRIBUTE) ?? ''}`
}

function subscribeBody(listener: () => void): () => void {
  listeners.add(listener)
  if (observer === undefined && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => { for (const notify of [...listeners]) notify() })
    observer.observe(document.body, { attributes: true, attributeFilter: [DARK_ATTRIBUTE, PALETTE_ATTRIBUTE] })
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      observer?.disconnect()
      observer = undefined
    }
  }
}

/** The surface and palette a glyph should render for. */
export interface GlyphSurface {
  readonly tone: GlyphTone
  /** Palette named by the page, or the explicit prop; empty when none was named. */
  readonly palette: GlyphPaletteName
}

/**
 * Resolve the surface a glyph sits on, following the page unless a prop overrides it.
 * @param tone - `'auto'` follows the theme; `'dark'` or `'light'` forces it.
 * @param palette - explicit palette name; omitted follows `<body data-ta-glyph-palette>`.
 * @returns the resolved tone and palette name (empty when nothing named one).
 */
export function useGlyphSurface(tone: 'auto' | GlyphTone = 'auto', palette?: GlyphPaletteName): GlyphSurface {
  const snapshot = useSyncExternalStore(subscribeBody, readBody, () => `dark${SEPARATOR}`)
  const [bodyTone, bodyPalette = ''] = snapshot.split(SEPARATOR) as [GlyphTone, string?]
  return { tone: tone === 'auto' ? bodyTone : tone, palette: palette ?? bodyPalette }
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReduced(listener: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => {}
  const query = matchMedia(REDUCED_QUERY)
  query.addEventListener('change', listener)
  return () => { query.removeEventListener('change', listener) }
}

function readReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCED_QUERY).matches
}

/**
 * Whether the user asked the system for reduced motion; updates live.
 * @returns true when animations should be replaced by the finished mark.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, readReduced, () => false)
}
