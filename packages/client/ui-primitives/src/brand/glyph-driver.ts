/**
 * Applies a {@link GlyphFrame} to a rendered glyph. Frames change many times a
 * second, so they bypass React: the driver finds the few animated elements once
 * (they carry `data-glyph-*` attributes) and rewrites their attributes in place.
 */
import { GLYPH_PIECES, GLYPH_ROCKET_DIR, type GlyphPiece } from './glyph-geometry.ts'
import type { GlyphLayout } from './glyph-layout.ts'
import {
  beamSlices, headPlacement, rocketPose, pieceSpans, type GlyphFrame, type PieceSpan,
} from './glyph-model.ts'

/** Writes frames to one rendered glyph. */
export interface GlyphDriver {
  /**
   * Show a frame.
   * @param frame - the instant to show.
   */
  apply(frame: GlyphFrame): void
}

/**
 * Stroke dash that shows only part of a path.
 * @param path - the mask stroke to clip.
 * @param length - the spine's full length.
 * @param span - the visible `[from, to]` slice.
 */
function showSpan(path: Element, length: number, [from, to]: PieceSpan): void {
  if (to - from <= 0.01) {
    path.setAttribute('stroke-dasharray', `0 ${length + 10}`)
    path.setAttribute('stroke-dashoffset', '0')
  } else {
    path.setAttribute('stroke-dasharray', `${to - from} ${length * 2 + 400}`)
    path.setAttribute('stroke-dashoffset', String(-from))
  }
}

/**
 * Bind a driver to a rendered glyph.
 * @param svg - the glyph's `<svg>`, rendered by `TraceGlyph`.
 * @param layout - the glyph layout the markup was rendered with.
 * @returns the driver.
 */
export function createGlyphDriver(svg: SVGSVGElement, layout: GlyphLayout): GlyphDriver {
  const reveal = {} as Record<GlyphPiece, Element | null>
  const beam = {} as Record<GlyphPiece, Element[]>
  for (const piece of GLYPH_PIECES) {
    reveal[piece] = svg.querySelector(`[data-glyph-reveal="${piece}"]`)
    beam[piece] = [...svg.querySelectorAll(`[data-glyph-beam="${piece}"]`)]
  }
  const rockets = [...svg.querySelectorAll('[data-glyph-rocket]')]
  const beamRockets = [...svg.querySelectorAll('[data-glyph-rocket-beam]')]
  const head = svg.querySelector('[data-glyph-head]')
  const wipe = svg.querySelector('[data-glyph-wipe]')
  const angle = layout.neckAngle * Math.PI / 180
  const { neckPoint } = layout
  let lastWipe = Number.NaN
  // True once the beam strokes were clipped to nothing and the beam has not run since; they render unclipped, so false at the start.
  let beamHidden = false

  const place = (elements: Element[], at: number, opacity: number, fly: number): void => {
    if (elements.length === 0) return
    const pose = rocketPose(layout, at, fly, GLYPH_ROCKET_DIR)
    const transform = `translate(${neckPoint.x + pose.x} ${neckPoint.y + pose.y}) rotate(${pose.rotate}) translate(${-neckPoint.x} ${-neckPoint.y})`
    for (const element of elements) {
      element.setAttribute('transform', transform)
      element.setAttribute('opacity', String(opacity))
    }
  }

  return {
    apply(frame) {
      const spans = pieceSpans(layout, frame.window[0], frame.window[1])
      for (const piece of GLYPH_PIECES) {
        const path = reveal[piece]
        if (path) showSpan(path, layout.lengths[piece], spans[piece])
      }
      if (beam.trail.length > 0) {
        if (frame.beam) {
          beamSlices(layout, frame.beam).forEach((slice, i) => {
            for (const piece of GLYPH_PIECES) {
              const path = beam[piece][i]
              if (path) showSpan(path, layout.lengths[piece], slice[piece])
            }
          })
          beamHidden = false
        } else if (!beamHidden) {
          // The beam strokes render unclipped until written, so without a beam they would paint the whole mark.
          for (const piece of GLYPH_PIECES) {
            for (const path of beam[piece]) showSpan(path, layout.lengths[piece], [0, 0])
          }
          beamHidden = true
        }
      }
      place(rockets, frame.rocket.at, frame.rocket.opacity, frame.rocket.fly)
      place(beamRockets, layout.end, frame.beamRocket, 0)
      if (head) {
        const placement = headPlacement(layout, frame.head.at)
        const point = layout.spines[placement.piece].pointAt(placement.offset)
        head.setAttribute('cx', String(point.x))
        head.setAttribute('cy', String(point.y))
        head.setAttribute('opacity', String(frame.head.opacity * placement.visibility))
      }
      if (wipe && frame.wipe !== lastWipe) {
        lastWipe = frame.wipe
        const dx = Math.cos(angle)
        const dy = Math.sin(angle)
        wipe.setAttribute('x1', String(neckPoint.x + dx * frame.wipe))
        wipe.setAttribute('y1', String(neckPoint.y + dy * frame.wipe))
        wipe.setAttribute('x2', String(neckPoint.x + dx * (frame.wipe + 40)))
        wipe.setAttribute('y2', String(neckPoint.y + dy * (frame.wipe + 40)))
      }
    },
  }
}
