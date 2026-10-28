/**
 * Where each piece of the glyph sits along the single "band" that the animations
 * walk: trail, a jump, the right lobe, a link under the crossing, the left lobe,
 * and the body up to the neck where it turns into the rocket. Derived from the
 * spines in `glyph-geometry.ts`, so changing the artwork needs no second edit.
 */
import { GLYPH_NECK, GLYPH_PIECES, GLYPH_SPINES, type GlyphPiece } from './glyph-geometry.ts'
import { samplePath, type GlyphPoint, type SampledPath } from './glyph-path.ts'

/** Dark gap between the trail and the right lobe, in view-box units. */
const JUMP = 150

/** Link between the right lobe and the left lobe, in view-box units. */
const LINK = 110

/** Step of the search for the spine point nearest the neck, in view-box units. */
const NECK_SEARCH_STEP = 2

/** Resolved positions of the glyph's pieces along the band. */
export interface GlyphLayout {
  /** Measured spine of each piece. */
  readonly spines: Readonly<Record<GlyphPiece, SampledPath>>
  /** Arc length of each spine. */
  readonly lengths: Readonly<Record<GlyphPiece, number>>
  /** Band position where each piece starts. */
  readonly offsets: Readonly<Record<GlyphPiece, number>>
  /** Band intervals with no ink (the jump and the link); the head fades out inside them. */
  readonly gaps: readonly (readonly [number, number])[]
  /** Arc length along the body spine at which the body becomes the rocket. */
  readonly neck: number
  /** Band position of the end of the visible stroke. */
  readonly end: number
  /** Direction of the body spine at the neck, in degrees. */
  readonly neckAngle: number
  /** Body spine point at the neck; the rocket pivots around it. */
  readonly neckPoint: GlyphPoint
  /** Body spine points that bound the body-to-rocket cross-fade. */
  readonly fade: { readonly from: GlyphPoint; readonly to: GlyphPoint }
}

/**
 * Find the arc length of the spine point closest to a target.
 * @param path - sampled spine.
 * @param target - view-box point.
 * @returns the arc length of the nearest sampled point.
 */
function nearest(path: SampledPath, target: readonly [number, number]): number {
  let best = 0
  let bestDistance = Infinity
  for (let s = 0; s <= path.length; s += NECK_SEARCH_STEP) {
    const point = path.pointAt(s)
    const distance = (point.x - target[0]) ** 2 + (point.y - target[1]) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = s
    }
  }
  return best
}

/**
 * Measure the glyph and place its pieces along the band.
 * @param spines - spine data per piece; defaults to the shipped artwork.
 * @param neckTarget - where the body becomes the rocket; defaults to the shipped artwork's.
 * @returns the layout.
 */
export function buildGlyphLayout(
  spines: Readonly<Record<GlyphPiece, string>> = GLYPH_SPINES,
  neckTarget: readonly [number, number] = GLYPH_NECK,
): GlyphLayout {
  const sampled = Object.fromEntries(
    GLYPH_PIECES.map(piece => [piece, samplePath(spines[piece])]),
  ) as Record<GlyphPiece, SampledPath>
  const lengths = Object.fromEntries(
    GLYPH_PIECES.map(piece => [piece, sampled[piece].length]),
  ) as Record<GlyphPiece, number>
  const offsets: Record<GlyphPiece, number> = {
    trail: 0,
    loop: lengths.trail + JUMP,
    body: lengths.trail + JUMP + lengths.loop + LINK,
  }
  const body = sampled.body
  const neck = nearest(body, neckTarget)
  return {
    spines: sampled,
    lengths,
    offsets,
    gaps: [[lengths.trail, offsets.loop], [offsets.loop + lengths.loop, offsets.body]],
    neck,
    end: offsets.body + neck,
    neckAngle: body.angleAt(neck),
    neckPoint: body.pointAt(neck),
    fade: { from: body.pointAt(neck - 100), to: body.pointAt(neck - 32) },
  }
}

let shared: GlyphLayout | undefined

/**
 * The layout of the shipped artwork, measured once per page and shared by every glyph.
 * @returns the shared layout.
 */
export function getGlyphLayout(): GlyphLayout {
  shared ??= buildGlyphLayout()
  return shared
}
