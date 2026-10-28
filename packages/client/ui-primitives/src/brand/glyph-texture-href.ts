/**
 * Address of each shaded texture. In a browser the base64 payload is decoded once
 * into a Blob URL that every glyph on the page shares, instead of repeating the
 * payload in every instance's markup; anywhere else (server rendering, jsdom, the
 * icon generator) it stays an inline data URI, which is self-contained.
 */
import type { GlyphPiece } from './glyph-geometry.ts'
import { GLYPH_TEXTURES } from './glyph-textures.ts'

const cache = new Map<GlyphPiece, string>()

/**
 * The `href` to give the `<image>` of a piece's texture.
 * @param piece - glyph piece.
 * @returns a shared `blob:` URL in a browser, a `data:` URI elsewhere.
 */
export function glyphTextureHref(piece: GlyphPiece): string {
  const cached = cache.get(piece)
  if (cached !== undefined) return cached
  const { webp } = GLYPH_TEXTURES[piece]
  let href = `data:image/webp;base64,${webp}`
  if (typeof document !== 'undefined' && typeof atob === 'function' && typeof URL.createObjectURL === 'function') {
    try {
      const raw = atob(webp)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
      href = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }))
    } catch {
      // Keep the data URI: it renders the same, only larger.
    }
  }
  cache.set(piece, href)
  return href
}
