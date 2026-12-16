/**
 * The glyph's animations as pure functions: given a mode, the seconds since it
 * started and the layout, they return the {@link GlyphFrame} to show. Nothing here
 * touches the DOM or a clock, so every mode can be tested by sampling it.
 */
import { GLYPH_PIECES, type GlyphPiece } from './glyph-geometry.ts'
import type { GlyphLayout } from './glyph-layout.ts'

/**
 * How the glyph behaves.
 * - `static`: the finished mark.
 * - `logo`: draws itself once, then rests.
 * - `loader`: draws, holds, then erases while the rocket launches; loops.
 * - `beam`: the finished mark with a pulse of light travelling along the stroke; loops.
 * - `progress`: draws exactly as far as `progress` (0 to 1).
 */
export type GlyphMode = 'static' | 'logo' | 'loader' | 'beam' | 'progress'

/** What a drawing mode hands over to once it has finished drawing: the beam, which lights the finished mark. */
export type GlyphThen = 'beam'

/** Stroke window `[from, to]` along the band that is currently inked. */
export type GlyphWindow = readonly [from: number, to: number]

/** Everything the renderer needs to show one instant of the glyph. */
export interface GlyphFrame {
  /** Inked part of the band. */
  readonly window: GlyphWindow
  /** The rocket: where it rides on the band, how visible it is, and how far it has flown away. */
  readonly rocket: { readonly at: number; readonly opacity: number; readonly fly: number }
  /** The luminous head at the tip of the stroke. */
  readonly head: { readonly at: number; readonly opacity: number }
  /** Position of the eraser along the rocket's axis; {@link NO_WIPE} when it is off. */
  readonly wipe: number
  /** Window lit by the beam, or `null` when there is no beam. */
  readonly beam: GlyphWindow | null
  /** Opacity of the rocket's beam copy. */
  readonly beamRocket: number
}

/** Eraser position that leaves the rocket untouched. */
export const NO_WIPE = -9999

/** Seconds the `logo` draw takes. */
export const LOGO_SECONDS = 2.3

/** Seconds after the draw ends that the head takes to fade out. */
const LOGO_HEAD_FADE_SECONDS = 1 / 3

/** Opacity steps of the beam; each step is one band slice, brighter toward the head. */
export const BEAM_STEPS: readonly number[] = Array.from(
  { length: 18 },
  (_, i) => Number((((i + 1) / 18) ** 1.8).toFixed(3)),
)

/** Distance over which the rocket fades in before the stroke ends. */
const ROCKET_RUN = 330

/** Distance the rocket flies after the eraser passes the neck. */
const ROCKET_LAUNCH = 190

const LOADER_DRAW = 2.2
const LOADER_HOLD = 0.4
const LOADER_ERASE = 1.35
const LOADER_REST = 0.3

/** Seconds a loader that is told to finish while erased, or erasing, takes to draw the mark again. */
const LOADER_REDRAW = 1.2
const BEAM_SWEEP = 2.8
const BEAM_REST = 0.5

/** Seconds one beam sweep takes, rest included. */
export const BEAM_CYCLE_SECONDS = BEAM_SWEEP + BEAM_REST

/** Seconds of one loader cycle: draw, hold, erase and rest. */
const LOADER_CYCLE = LOADER_DRAW + LOADER_HOLD + LOADER_ERASE + LOADER_REST
const BEAM_WIDTH = 560

const ease = (x: number): number => x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x))

/**
 * Opacity of the rocket given how much of the stroke has been drawn.
 * @param layout - glyph layout.
 * @param s - band position of the stroke tip.
 * @returns 0 until the last stretch, rising to 1 at the end.
 */
export function rocketOpacity(layout: GlyphLayout, s: number): number {
  return clamp01((s - (layout.end - ROCKET_RUN)) / 70)
}

/**
 * The finished mark: everything inked, rocket in place, no head, no beam.
 * @param layout - glyph layout.
 * @returns the resting frame.
 */
export function staticFrame(layout: GlyphLayout): GlyphFrame {
  return {
    window: [0, layout.end],
    rocket: { at: layout.end, opacity: 1, fly: 0 },
    head: { at: layout.end, opacity: 0 },
    wipe: NO_WIPE,
    beam: null,
    beamRocket: 0,
  }
}

/** How a drawing mode ends: which mode follows it, how many times that runs, and when a loader was told to finish. */
export interface GlyphSequence {
  /** Mode that follows the draw; without it a `logo` rests on the finished mark and a `loader` loops. */
  readonly then?: GlyphThen | undefined
  /** How many beam sweeps run before the mark rests; absent means they repeat for as long as the glyph is shown. */
  readonly beamCycles?: number | undefined
  /** Seconds since the start at which a `loader` was told to finish; absent while it should keep looping. */
  readonly settleAt?: number | undefined
}

/** Inputs of {@link glyphFrame}. */
export interface GlyphFrameInput extends GlyphSequence {
  readonly mode: GlyphMode
  /** Seconds since the animation started. */
  readonly t: number
  /** Fraction drawn, for `progress`. */
  readonly progress?: number | undefined
  readonly layout: GlyphLayout
  /** When true every mode shows {@link staticFrame} (except `progress`, which is data). */
  readonly reducedMotion?: boolean | undefined
}

/**
 * The frame to show.
 * @param input - mode, time, progress, layout and the reduced-motion preference.
 * @returns the frame.
 */
export function glyphFrame(input: GlyphFrameInput): GlyphFrame {
  const { mode, t, progress = 0, layout, reducedMotion = false, then, beamCycles, settleAt } = input
  const end = layout.end
  if (mode === 'progress') {
    const s = clamp01(progress) * end
    return {
      ...staticFrame(layout),
      window: [0, s],
      rocket: { at: s, opacity: rocketOpacity(layout, s), fly: 0 },
      head: { at: s, opacity: progress < 1 ? 1 : 0 },
    }
  }
  if (mode === 'static' || reducedMotion) return staticFrame(layout)

  if (mode === 'logo') {
    const drawn = LOGO_SECONDS + LOGO_HEAD_FADE_SECONDS
    if (then === 'beam' && t >= drawn) return afterBeam(layout, t - drawn, beamCycles)
    const k = Math.min(1, t / LOGO_SECONDS)
    const s = ease(k) * end
    return {
      ...staticFrame(layout),
      window: [0, s],
      rocket: { at: s, opacity: rocketOpacity(layout, s), fly: 0 },
      head: { at: s, opacity: k < 1 ? 1 : Math.max(0, 1 - (t - LOGO_SECONDS) * 3) },
    }
  }

  if (mode === 'loader') {
    if (then === 'beam' && settleAt !== undefined) {
      const finish = loaderFinish(settleAt)
      if (t >= finish.handOver) return afterBeam(layout, t - finish.handOver, beamCycles)
      if (finish.redrawAt !== undefined && t >= finish.redrawAt) {
        return drawingFrame(layout, ease((t - finish.redrawAt) / LOADER_REDRAW) * end)
      }
    }
    const cycle = LOADER_CYCLE
    const c = t % cycle
    const reach = end + ROCKET_LAUNCH
    if (c < LOADER_DRAW) return drawingFrame(layout, ease(c / LOADER_DRAW) * end)
    if (c < LOADER_DRAW + LOADER_HOLD) {
      return {
        ...staticFrame(layout),
        head: { at: end, opacity: Math.max(0, 1 - (c - LOADER_DRAW) * 5) },
      }
    }
    if (c < LOADER_DRAW + LOADER_HOLD + LOADER_ERASE) {
      const front = ease((c - LOADER_DRAW - LOADER_HOLD) / LOADER_ERASE) * reach
      const k = Math.max(0, (front - (end - 140)) / (ROCKET_LAUNCH + 140))
      return {
        ...staticFrame(layout),
        window: [Math.min(end, front), end],
        rocket: { at: end, opacity: 1 - Math.max(0, (k - 0.75) / 0.25), fly: k * k * 150 },
        head: { at: end, opacity: 0 },
        wipe: front - end - 20,
      }
    }
    return {
      ...staticFrame(layout),
      window: [end, end],
      rocket: { at: end, opacity: 0, fly: 0 },
      head: { at: end, opacity: 0 },
    }
  }

  return beamFrame(layout, t)
}

/**
 * The beam: a pulse of light that travels along the finished mark and out through the rocket; it repeats.
 * @param layout - glyph layout.
 * @param t - seconds since the beam started.
 * @returns the frame.
 */
function beamFrame(layout: GlyphLayout, t: number): GlyphFrame {
  const end = layout.end
  const c = (t % BEAM_CYCLE_SECONDS) / BEAM_SWEEP
  const s = c * (end + BEAM_WIDTH)
  const tail = clamp01((s - end) / BEAM_WIDTH)
  return {
    ...staticFrame(layout),
    beam: [s - BEAM_WIDTH, Math.min(s, end)],
    beamRocket: s >= end ? Math.max(0, 1 - tail * 1.6) : 0,
    head: { at: Math.min(s, end), opacity: s < end ? 1 : Math.max(0, 1 - tail * 3) },
  }
}

/**
 * The beam after a drawing mode, for the number of sweeps asked; once they are done the mark rests, finished.
 * @param layout - glyph layout.
 * @param t - seconds since the beam started.
 * @param cycles - sweeps to run, or `undefined` to repeat for good.
 * @returns the frame.
 */
function afterBeam(layout: GlyphLayout, t: number, cycles: number | undefined): GlyphFrame {
  if (cycles !== undefined && t >= cycles * BEAM_CYCLE_SECONDS) return staticFrame(layout)
  return beamFrame(layout, t)
}

/**
 * The mark with its stroke drawn up to a band position, the rocket fading in at the end.
 * @param layout - glyph layout.
 * @param b - band position of the stroke tip.
 * @returns the frame.
 */
function drawingFrame(layout: GlyphLayout, b: number): GlyphFrame {
  return {
    ...staticFrame(layout),
    window: [0, b],
    rocket: { at: b, opacity: rocketOpacity(layout, b), fly: 0 },
    head: { at: b, opacity: 1 },
  }
}

/** How a loader that was told to finish reaches the beam. */
interface LoaderFinish {
  /** Seconds since the start at which a fresh, faster draw begins; absent when the loader finishes the draw or hold it is in. */
  readonly redrawAt?: number
  /** Seconds since the start at which the beam begins. */
  readonly handOver: number
}

/**
 * How a loader that was told to finish reaches the beam. A loader is always left on the finished mark,
 * never part-way. Told during a draw it finishes that draw; told while the finished mark is held it hands
 * over at once; told while the mark is erasing or erased it starts drawing it again at once, in
 * {@link LOADER_REDRAW} seconds, instead of waiting for the cycle to end and for a full draw, which left the
 * mark empty for seconds after the work had finished.
 * @param settleAt - seconds since the start at which it was told to finish.
 * @returns when the redraw, if any, and the beam begin.
 */
function loaderFinish(settleAt: number): LoaderFinish {
  const cycleStart = Math.floor(settleAt / LOADER_CYCLE) * LOADER_CYCLE
  const at = settleAt - cycleStart
  if (at < LOADER_DRAW) return { handOver: cycleStart + LOADER_DRAW }
  if (at < LOADER_DRAW + LOADER_HOLD) return { handOver: settleAt }
  return { redrawAt: settleAt, handOver: settleAt + LOADER_REDRAW }
}

/**
 * Whether a mode has finished for good, so its ticker can stop.
 * @param mode - glyph mode.
 * @param t - seconds since it started.
 * @param sequence - what follows the draw; a beam with no `beamCycles` never finishes.
 * @returns true once a one-shot has finished, or a draw and its beam sweeps are over; false for looping modes.
 */
export function isSettled(mode: GlyphMode, t: number, sequence: GlyphSequence = {}): boolean {
  if (mode === 'static' || mode === 'progress') return true
  const { then, beamCycles, settleAt } = sequence
  const drawn = LOGO_SECONDS + LOGO_HEAD_FADE_SECONDS
  if (mode === 'logo') {
    if (then !== 'beam') return t > drawn
    return beamCycles !== undefined && t > drawn + beamCycles * BEAM_CYCLE_SECONDS
  }
  if (mode === 'loader' && then === 'beam' && settleAt !== undefined && beamCycles !== undefined) {
    return t > loaderFinish(settleAt).handOver + beamCycles * BEAM_CYCLE_SECONDS
  }
  return false
}

/** Visible slice `[from, to]` of one piece's spine, in arc-length units. */
export type PieceSpan = readonly [from: number, to: number]

/**
 * Translate a band window into each piece's own arc length.
 * @param layout - glyph layout.
 * @param from - band position the window starts at.
 * @param to - band position the window ends at.
 * @returns the span of every piece, clamped to its length (empty spans are `[0, 0]`-like).
 */
export function pieceSpans(layout: GlyphLayout, from: number, to: number): Record<GlyphPiece, PieceSpan> {
  const spans = {} as Record<GlyphPiece, PieceSpan>
  for (const piece of GLYPH_PIECES) {
    const length = layout.lengths[piece]
    const clamp = (v: number): number => Math.max(0, Math.min(length, v))
    spans[piece] = [clamp(from - layout.offsets[piece]), clamp(to - layout.offsets[piece])]
  }
  return spans
}

/**
 * Split the beam window into slices, one per {@link BEAM_STEPS} opacity.
 * @param layout - glyph layout.
 * @param window - the beam window.
 * @returns for each step, the span of every piece.
 */
export function beamSlices(layout: GlyphLayout, window: GlyphWindow): Record<GlyphPiece, PieceSpan>[] {
  const [a, b] = window
  const n = BEAM_STEPS.length
  return BEAM_STEPS.map((_, i) => pieceSpans(layout, a + (b - a) * i / n, a + (b - a) * (i + 1) / n))
}

/** Where the head sits and how visible it is. */
export interface HeadPlacement {
  readonly piece: GlyphPiece
  /** Arc length along that piece's spine. */
  readonly offset: number
  /** 0 inside the dark gaps, 1 on ink; multiplies the frame's head opacity. */
  readonly visibility: number
}

/**
 * Locate the head on the pieces and fade it across the gaps.
 * @param layout - glyph layout.
 * @param s - band position.
 * @returns the piece, the arc length on it and the gap visibility.
 */
export function headPlacement(layout: GlyphLayout, s: number): HeadPlacement {
  let visibility = 1
  for (const [g0, g1] of layout.gaps) {
    const d = s < g0 ? g0 - s : s > g1 ? s - g1 : 0
    visibility = Math.min(visibility, Math.min(1, d / 70) ** 2)
  }
  const piece: GlyphPiece = s >= layout.offsets.body ? 'body' : s >= layout.offsets.loop ? 'loop' : 'trail'
  const offset = Math.max(0, Math.min(layout.lengths[piece], s - layout.offsets[piece]))
  return { piece, offset, visibility }
}

/** Position of the rocket, as a translation and a rotation around the neck. */
export interface RocketPose {
  readonly x: number
  readonly y: number
  readonly rotate: number
}

/**
 * Where the rocket rides while the stroke is still being drawn, then where it flies.
 * @param layout - glyph layout.
 * @param s - band position the rocket rides at.
 * @param fly - distance flown along `direction` after launch.
 * @param direction - unit launch direction.
 * @returns translation (relative to the neck) and rotation (degrees, around the neck).
 */
export function rocketPose(
  layout: GlyphLayout,
  s: number,
  fly: number,
  direction: readonly [number, number],
): RocketPose {
  const along = Math.max(0, Math.min(layout.neck, s - layout.offsets.body))
  const point = layout.spines.body.pointAt(along)
  const rotate = along < layout.neck
    ? layout.spines.body.angleAt(Math.max(6, along)) - layout.neckAngle
    : 0
  return {
    x: point.x - layout.neckPoint.x + direction[0] * fly,
    y: point.y - layout.neckPoint.y + direction[1] * fly,
    rotate,
  }
}
