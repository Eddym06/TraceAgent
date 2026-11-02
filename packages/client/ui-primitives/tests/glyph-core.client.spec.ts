import { describe, expect, it } from 'vitest'
import { GLYPH_NECK, GLYPH_PIECES, GLYPH_SPINES } from '../src/brand/glyph-geometry.ts'
import { buildGlyphLayout, getGlyphLayout } from '../src/brand/glyph-layout.ts'
import {
  beamSlices, BEAM_CYCLE_SECONDS, BEAM_STEPS, glyphFrame, headPlacement, isSettled, LOGO_SECONDS, NO_WIPE, pieceSpans,
  rocketOpacity, rocketPose, staticFrame,
} from '../src/brand/glyph-model.ts'
import { samplePath } from '../src/brand/glyph-path.ts'
import {
  DEFAULT_GLYPH_PALETTE, DEFAULT_GLYPH_PALETTES, getGlyphPalette, glyphPaletteNames, registerGlyphPalette,
} from '../src/brand/glyph-palettes.ts'

const layout = getGlyphLayout()
const END = layout.end

describe('samplePath', () => {
  it('measures a straight cubic exactly and walks it by arc length', () => {
    const path = samplePath('M0 0C0 0 10 0 10 0')
    expect(path.length).toBeCloseTo(10, 3)
    expect(path.pointAt(5).x).toBeCloseTo(5, 1)
    expect(path.angleAt(5)).toBeCloseTo(0, 3)
  })

  it('clamps points outside the path to its ends', () => {
    const path = samplePath('M0 0C0 0 0 10 0 10')
    expect(path.pointAt(-5)).toEqual({ x: 0, y: 0 })
    expect(path.pointAt(99).y).toBeCloseTo(10, 3)
    expect(path.angleAt(5)).toBeCloseTo(90, 3)
  })

  it('reads chained segments and decimals', () => {
    const path = samplePath('M0.5 0C0.5 0 3 0 3 0 3 0 3 4 3 4')
    expect(path.length).toBeCloseTo(2.5 + 4, 2)
  })

  it('answers the start for a zero-length span', () => {
    const path = samplePath('M1 1C1 1 1 1 1 1')
    expect(path.length).toBe(0)
    expect(path.pointAt(3)).toEqual({ x: 1, y: 1 })
  })

  it('rejects commands the spines never use', () => {
    expect(() => samplePath('M0 0L5 5')).toThrow('unsupported command L')
  })

  it('rejects data with no segment', () => {
    expect(() => samplePath('M0 0')).toThrow('at least one segment')
    expect(() => samplePath('')).toThrow('at least one segment')
  })

  it('rejects coordinates that precede any command', () => {
    expect(() => samplePath('5 5')).toThrow('before a command')
  })

  it('rejects a segment that runs out of numbers', () => {
    expect(() => samplePath('M0 0C1 1 2')).toThrow('expected a number')
  })
})

describe('glyph layout', () => {
  it('places trail, loop and body in order with a gap between each', () => {
    expect(layout.offsets.trail).toBe(0)
    expect(layout.offsets.loop).toBeGreaterThan(layout.lengths.trail)
    expect(layout.offsets.body).toBeGreaterThan(layout.offsets.loop + layout.lengths.loop)
    expect(layout.gaps).toEqual([
      [layout.lengths.trail, layout.offsets.loop],
      [layout.offsets.loop + layout.lengths.loop, layout.offsets.body],
    ])
  })

  it('puts the neck on the body spine where the artwork says the rocket starts', () => {
    expect(layout.neck).toBeGreaterThan(0)
    expect(layout.neck).toBeLessThan(layout.lengths.body)
    expect(layout.end).toBe(layout.offsets.body + layout.neck)
    expect(Math.hypot(layout.neckPoint.x - GLYPH_NECK[0], layout.neckPoint.y - GLYPH_NECK[1])).toBeLessThan(8)
  })

  it('keeps the cross-fade behind the neck', () => {
    expect(layout.fade.from).toEqual(layout.spines.body.pointAt(layout.neck - 100))
    expect(layout.fade.to).toEqual(layout.spines.body.pointAt(layout.neck - 32))
  })

  it('measures every shipped spine and shares the layout', () => {
    for (const piece of GLYPH_PIECES) expect(layout.lengths[piece]).toBeGreaterThan(100)
    expect(getGlyphLayout()).toBe(layout)
    expect(buildGlyphLayout(GLYPH_SPINES, GLYPH_NECK).end).toBeCloseTo(layout.end, 6)
  })
})

describe('glyph frames', () => {
  const input = { layout } as const

  it('rests as the finished mark', () => {
    const frame = staticFrame(layout)
    expect(frame.window).toEqual([0, END])
    expect(frame.rocket).toEqual({ at: END, opacity: 1, fly: 0 })
    expect(frame.head.opacity).toBe(0)
    expect(frame.wipe).toBe(NO_WIPE)
    expect(frame.beam).toBeNull()
  })

  it('draws the logo from nothing to everything, then fades the head', () => {
    const start = glyphFrame({ ...input, mode: 'logo', t: 0 })
    expect(start.window).toEqual([0, 0])
    expect(start.head.opacity).toBe(1)
    const middle = glyphFrame({ ...input, mode: 'logo', t: LOGO_SECONDS / 2 })
    expect(middle.window[1]).toBeGreaterThan(0)
    expect(middle.window[1]).toBeLessThan(END)
    const ending = glyphFrame({ ...input, mode: 'logo', t: LOGO_SECONDS + 0.1 })
    expect(ending.window).toEqual([0, END])
    expect(ending.head.opacity).toBeGreaterThan(0)
    expect(ending.head.opacity).toBeLessThan(1)
    expect(glyphFrame({ ...input, mode: 'logo', t: LOGO_SECONDS + 5 }).head.opacity).toBe(0)
  })

  it('draws the logo late in the first half more slowly than it finishes (ease in and out)', () => {
    const a = glyphFrame({ ...input, mode: 'logo', t: 0.2 }).window[1]
    const b = glyphFrame({ ...input, mode: 'logo', t: LOGO_SECONDS - 0.2 }).window[1]
    expect(a).toBeLessThan(END * 0.05)
    expect(b).toBeGreaterThan(END * 0.95)
  })

  it('reveals the rocket only near the end of the stroke', () => {
    expect(rocketOpacity(layout, 0)).toBe(0)
    expect(rocketOpacity(layout, END)).toBe(1)
    const mid = rocketOpacity(layout, END - 300)
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
  })

  it('runs the loader through draw, hold, erase and rest, then loops', () => {
    const draw = glyphFrame({ ...input, mode: 'loader', t: 1 })
    expect(draw.window[0]).toBe(0)
    expect(draw.window[1]).toBeGreaterThan(0)
    expect(draw.head.opacity).toBe(1)

    const hold = glyphFrame({ ...input, mode: 'loader', t: 2.2 + 0.1 })
    expect(hold.window).toEqual([0, END])
    expect(hold.head.opacity).toBeGreaterThan(0)

    const erase = glyphFrame({ ...input, mode: 'loader', t: 2.2 + 0.4 + 1.1 })
    expect(erase.window[0]).toBeGreaterThan(0)
    expect(erase.window[1]).toBe(END)
    expect(erase.rocket.fly).toBeGreaterThan(0)
    expect(erase.wipe).toBeGreaterThan(NO_WIPE)
    expect(erase.head.opacity).toBe(0)

    const rest = glyphFrame({ ...input, mode: 'loader', t: 2.2 + 0.4 + 1.35 + 0.1 })
    expect(rest.window).toEqual([END, END])
    expect(rest.rocket.opacity).toBe(0)

    const cycle = 2.2 + 0.4 + 1.35 + 0.3
    expect(glyphFrame({ ...input, mode: 'loader', t: 1 + cycle }).window[1]).toBeCloseTo(draw.window[1], 3)
  })

  it('lets the rocket launch before the eraser has fully passed it', () => {
    const early = glyphFrame({ ...input, mode: 'loader', t: 2.2 + 0.4 + 0.2 })
    expect(early.rocket.fly).toBe(0)
    expect(early.rocket.opacity).toBe(1)
    const late = glyphFrame({ ...input, mode: 'loader', t: 2.2 + 0.4 + 1.3 })
    expect(late.rocket.opacity).toBeLessThan(1)
  })

  it('sweeps a beam along the finished mark', () => {
    const start = glyphFrame({ ...input, mode: 'beam', t: 0 })
    expect(start.window).toEqual([0, END])
    expect(start.beam).toEqual([-560, 0])
    expect(start.beamRocket).toBe(0)

    const middle = glyphFrame({ ...input, mode: 'beam', t: 1.4 })
    expect(middle.beam![1]).toBeGreaterThan(0)
    expect(middle.beam![1]).toBeLessThanOrEqual(END)
    expect(middle.head.opacity).toBe(1)

    // Seconds at which the beam's tip has passed the end of the stroke by a fifth of its length.
    const tailT = 2.8 * (END + 0.2 * 560) / (END + 560)
    const tail = glyphFrame({ ...input, mode: 'beam', t: tailT })
    expect(tail.beam![1]).toBe(END)
    expect(tail.beamRocket).toBeGreaterThan(0)
    expect(tail.head.opacity).toBeLessThan(1)
  })

  it('draws progress exactly as far as asked, whatever the motion preference', () => {
    const half = glyphFrame({ ...input, mode: 'progress', t: 0, progress: 0.5, reducedMotion: true })
    expect(half.window).toEqual([0, END / 2])
    expect(half.head.opacity).toBe(1)
    const done = glyphFrame({ ...input, mode: 'progress', t: 0, progress: 1 })
    expect(done.window).toEqual([0, END])
    expect(done.head.opacity).toBe(0)
    expect(glyphFrame({ ...input, mode: 'progress', t: 0 }).window).toEqual([0, 0])
    expect(glyphFrame({ ...input, mode: 'progress', t: 0, progress: 7 }).window).toEqual([0, END])
  })

  it('shows the finished mark in every other mode when motion is reduced', () => {
    for (const mode of ['static', 'logo', 'loader', 'beam'] as const) {
      expect(glyphFrame({ ...input, mode, t: 0.3, reducedMotion: true })).toEqual(staticFrame(layout))
    }
  })

  it('knows when a one-shot mode is over', () => {
    expect(isSettled('static', 0)).toBe(true)
    expect(isSettled('progress', 0)).toBe(true)
    expect(isSettled('logo', 1)).toBe(false)
    expect(isSettled('logo', LOGO_SECONDS + 1)).toBe(true)
    expect(isSettled('loader', 1000)).toBe(false)
    expect(isSettled('beam', 1000)).toBe(false)
  })
})

describe('glyph geometry helpers', () => {
  it('translates a band window into per-piece spans, clamped to each piece', () => {
    const all = pieceSpans(layout, 0, END)
    expect(all.trail).toEqual([0, layout.lengths.trail])
    expect(all.loop).toEqual([0, layout.lengths.loop])
    expect(all.body[1]).toBeCloseTo(layout.neck, 6)
    const none = pieceSpans(layout, 0, 0)
    expect(none.trail).toEqual([0, 0])
    expect(none.body).toEqual([0, 0])
  })

  it('splits the beam window into one slice per opacity step that tile the window', () => {
    const slices = beamSlices(layout, [0, END])
    expect(slices).toHaveLength(BEAM_STEPS.length)
    expect(BEAM_STEPS[BEAM_STEPS.length - 1]).toBe(1)
    expect(BEAM_STEPS[0]).toBeLessThan(BEAM_STEPS[1]!)
    expect(slices[0]!.trail[0]).toBe(0)
  })

  it('fades the head inside the dark gaps and shows it on ink', () => {
    const [gapStart, gapEnd] = layout.gaps[0]!
    expect(headPlacement(layout, (gapStart + gapEnd) / 2).visibility).toBe(0)
    expect(headPlacement(layout, 10).visibility).toBe(1)
    const beforeGap = headPlacement(layout, gapStart - 35)
    expect(beforeGap.visibility).toBeGreaterThan(0)
    expect(beforeGap.visibility).toBeLessThan(1)
    expect(headPlacement(layout, gapEnd + 500).visibility).toBe(1)
  })

  it('finds the head on the piece that owns each band position', () => {
    expect(headPlacement(layout, 10).piece).toBe('trail')
    expect(headPlacement(layout, layout.offsets.loop + 10).piece).toBe('loop')
    expect(headPlacement(layout, layout.offsets.body + 10).piece).toBe('body')
    expect(headPlacement(layout, END + 1e6).offset).toBe(layout.lengths.body)
  })

  it('keeps the rocket still at the neck and turns it while it rides the stroke', () => {
    const rest = rocketPose(layout, END, 0, [0.7, -0.71])
    expect(rest).toEqual({ x: 0, y: 0, rotate: 0 })
    const flying = rocketPose(layout, END, 100, [0.7, -0.71])
    expect(flying.x).toBeCloseTo(70, 6)
    expect(flying.y).toBeCloseTo(-71, 6)
    const riding = rocketPose(layout, layout.offsets.body + layout.neck - 150, 0, [0.7, -0.71])
    expect(riding.x !== 0 || riding.y !== 0).toBe(true)
    expect(riding.rotate).not.toBe(0)
    expect(rocketPose(layout, 0, 0, [0, 0]).rotate).not.toBeNaN()
  })
})

describe('glyph palettes', () => {
  it('ships the original and the graphite palette and defaults to the original', () => {
    expect(glyphPaletteNames()).toEqual(expect.arrayContaining(['original', 'neutral']))
    expect(DEFAULT_GLYPH_PALETTE).toBe('original')
    expect(getGlyphPalette('original').toneMap).toBeNull()
    expect(getGlyphPalette('neutral').toneMap?.r).toHaveLength(6)
  })

  it('falls back to the colourful original on light and on dark surfaces', () => {
    expect(getGlyphPalette(undefined, 'light')).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette('nope', 'light')).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette(undefined, 'dark')).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette('nope', 'dark')).toBe(getGlyphPalette('original'))
    expect(DEFAULT_GLYPH_PALETTES).toEqual({ dark: 'original', light: 'original' })
  })

  it('falls back to the default for a missing or unknown name', () => {
    expect(getGlyphPalette()).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette('')).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette(null)).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette('nope')).toBe(getGlyphPalette('original'))
    expect(getGlyphPalette('neutral')).not.toBe(getGlyphPalette('original'))
  })

  it('accepts a registered palette by name', () => {
    const custom = { ...getGlyphPalette('original'), label: 'Custom', surface: '#123456' }
    registerGlyphPalette('custom-test', custom)
    expect(getGlyphPalette('custom-test')).toBe(custom)
    expect(glyphPaletteNames()).toContain('custom-test')
  })
})

describe('a draw that hands over to the beam', () => {
  const base = { layout, reducedMotion: false } as const
  const drawn = LOGO_SECONDS + 1 / 3

  it('draws the logo first and lights it with the beam once the draw and the head fade are over', () => {
    const drawing = glyphFrame({ ...base, mode: 'logo', t: 1, then: 'beam' })
    expect(drawing.beam).toBeNull()
    expect(drawing.head.opacity).toBe(1)
    const lit = glyphFrame({ ...base, mode: 'logo', t: drawn + 1, then: 'beam' })
    expect(lit.beam).not.toBeNull()
    expect(lit.window).toEqual([0, layout.end])
  })

  it('repeats the beam for good, or rests on the finished mark after the sweeps it was given', () => {
    const forever = glyphFrame({ ...base, mode: 'logo', t: drawn + 100 * BEAM_CYCLE_SECONDS + 1, then: 'beam' })
    expect(forever.beam).not.toBeNull()
    const twice = { ...base, mode: 'logo', then: 'beam', beamCycles: 2 } as const
    expect(glyphFrame({ ...twice, t: drawn + 2 * BEAM_CYCLE_SECONDS - 0.1 }).beam).not.toBeNull()
    expect(glyphFrame({ ...twice, t: drawn + 2 * BEAM_CYCLE_SECONDS })).toEqual(staticFrame(layout))
  })

  it('keeps a loader looping until it is told to finish, then ends on the finished mark with the beam', () => {
    const cycle = 2.2 + 0.4 + 1.35 + 0.3
    expect(glyphFrame({ ...base, mode: 'loader', t: cycle + 0.5, then: 'beam' }).beam).toBeNull()
    // Told to finish during the draw: it finishes that draw (2.2 s), then the beam runs.
    const duringDraw = { ...base, mode: 'loader', then: 'beam', settleAt: 1 } as const
    expect(glyphFrame({ ...duringDraw, t: 2.1 }).beam).toBeNull()
    expect(glyphFrame({ ...duringDraw, t: 2.3 }).beam).not.toBeNull()
    // Told to finish while the finished mark is held: the beam starts at once.
    const duringHold = { ...base, mode: 'loader', then: 'beam', settleAt: 2.4 } as const
    expect(glyphFrame({ ...duringHold, t: 2.39 }).beam).toBeNull()
    expect(glyphFrame({ ...duringHold, t: 2.5 }).beam).not.toBeNull()
    // Told to finish while it erases: it draws the mark again at once, in 1.2 s, then the beam runs.
    const duringErase = { ...base, mode: 'loader', then: 'beam', settleAt: 3.5 } as const
    expect(glyphFrame({ ...duringErase, t: 4.6 }).beam).toBeNull()
    expect(glyphFrame({ ...duringErase, t: 4.8 }).beam).not.toBeNull()
    // Told while it rests, erased: the same fast redraw.
    const duringRest = { ...base, mode: 'loader', then: 'beam', settleAt: 4.1 } as const
    expect(glyphFrame({ ...duringRest, t: 5.2 }).beam).toBeNull()
    expect(glyphFrame({ ...duringRest, t: 5.4 }).beam).not.toBeNull()
    // Without a hand-over a loader told to finish just keeps looping.
    expect(glyphFrame({ ...base, mode: 'loader', t: 2.3, settleAt: 1 }).beam).toBeNull()
  })

  it('redraws a loader that is told to finish while erased from nothing to the whole mark, with no pause', () => {
    const settleAt = 3.5
    const finishing = { ...base, mode: 'loader', then: 'beam', settleAt } as const
    // The redraw starts empty and grows monotonically to the full band; the rocket fades in only at the end.
    expect(glyphFrame({ ...finishing, t: settleAt }).window).toEqual([0, 0])
    let previous = 0
    for (let t = settleAt; t <= settleAt + 1.2; t += 0.05) {
      const frame = glyphFrame({ ...finishing, t })
      expect(frame.window[0]).toBe(0)
      expect(frame.window[1]).toBeGreaterThanOrEqual(previous)
      expect(frame.wipe).toBe(NO_WIPE)
      previous = frame.window[1]
    }
    expect(glyphFrame({ ...finishing, t: settleAt + 1.19 }).window[1]).toBeGreaterThan(layout.end * 0.97)
    expect(glyphFrame({ ...finishing, t: settleAt + 0.05 }).rocket.opacity).toBe(0)
    // After the redraw the mark is whole and lit; it is never less than whole once the beam starts.
    expect(glyphFrame({ ...finishing, t: settleAt + 1.3 }).window).toEqual([0, layout.end])
  })

  it('reports when the draw and its sweeps are over', () => {
    expect(isSettled('logo', drawn + 1, {})).toBe(true)
    expect(isSettled('logo', drawn - 0.1, {})).toBe(false)
    expect(isSettled('logo', drawn + 999, { then: 'beam' })).toBe(false)
    expect(isSettled('logo', drawn + 2 * BEAM_CYCLE_SECONDS + 0.1, { then: 'beam', beamCycles: 2 })).toBe(true)
    expect(isSettled('logo', drawn + BEAM_CYCLE_SECONDS, { then: 'beam', beamCycles: 2 })).toBe(false)
    const loader = { then: 'beam', beamCycles: 2, settleAt: 1 } as const
    expect(isSettled('loader', 2.2 + 2 * BEAM_CYCLE_SECONDS + 0.1, loader)).toBe(true)
    expect(isSettled('loader', 2.2 + BEAM_CYCLE_SECONDS, loader)).toBe(false)
    const erased = { then: 'beam', beamCycles: 2, settleAt: 3.5 } as const
    expect(isSettled('loader', 3.5 + 1.2 + 2 * BEAM_CYCLE_SECONDS + 0.1, erased)).toBe(true)
    expect(isSettled('loader', 3.5 + 1.2 + BEAM_CYCLE_SECONDS, erased)).toBe(false)
    expect(isSettled('loader', 100, { then: 'beam', beamCycles: 2 })).toBe(false)
    expect(isSettled('loader', 100, { then: 'beam', settleAt: 1 })).toBe(false)
    expect(isSettled('beam', 100, { then: 'beam', beamCycles: 2, settleAt: 1 })).toBe(false)
  })
})
