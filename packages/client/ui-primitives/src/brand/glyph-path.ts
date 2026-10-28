/**
 * DOM-free measurement of the glyph's spines. The browser's `getTotalLength` and
 * `getPointAtLength` would give the same numbers, but they need a rendered SVG, so
 * jsdom, server rendering and the icon generator could not use them. The spines
 * only use absolute `M` and `C` commands, which keeps this parser small.
 */

/** A point in view-box units. */
export interface GlyphPoint {
  readonly x: number
  readonly y: number
}

/** A path flattened to a polyline that can be walked by arc length. */
export interface SampledPath {
  /** Total arc length in view-box units. */
  readonly length: number
  /**
   * Point at an arc length.
   * @param s - distance from the start; clamped to `[0, length]`.
   */
  pointAt(s: number): GlyphPoint
  /**
   * Direction of travel at an arc length.
   * @param s - distance from the start; clamped to `[0, length]`.
   * @returns the angle in degrees, `atan2(dy, dx)` over a 12-unit chord.
   */
  angleAt(s: number): number
}

/** Samples per cubic segment; the spines' segments are short, so this is sub-pixel exact. */
const STEPS_PER_CURVE = 32

/** Chord, in arc-length units, over which a direction is measured. */
const ANGLE_CHORD = 12

/**
 * Read an element the surrounding loop has already bounded. Indexed reads are typed
 * `number | undefined`; every index used here is checked against the array's length
 * by the loop or the binary search that produced it.
 * @param values - the array.
 * @param index - an in-range index.
 * @returns the element.
 */
const at = (values: ArrayLike<number>, index: number): number => values[index] as number

/**
 * Flatten an `M`/`C` path and index it by arc length.
 * @param d - path data made only of absolute `M` and `C` commands.
 * @returns the sampled path.
 * @throws when the data uses another command or an incomplete segment.
 */
export function samplePath(d: string): SampledPath {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? []
  const xs: number[] = []
  const ys: number[] = []
  let cursor = 0
  let command = ''
  const number = (): number => {
    const value = Number(tokens[cursor++])
    if (!Number.isFinite(value)) throw new Error(`glyph path: expected a number near token ${cursor}`)
    return value
  }
  while (cursor < tokens.length) {
    const token = String(tokens[cursor])
    if (/[A-Za-z]/.test(token)) {
      if (token !== 'M' && token !== 'C') throw new Error(`glyph path: unsupported command ${token}`)
      command = token
      cursor++
      continue
    }
    if (command === 'M') {
      xs.push(number())
      ys.push(number())
      command = 'L'
    } else if (command === 'C') {
      const x0 = at(xs, xs.length - 1)
      const y0 = at(ys, ys.length - 1)
      const x1 = number(); const y1 = number()
      const x2 = number(); const y2 = number()
      const x3 = number(); const y3 = number()
      for (let i = 1; i <= STEPS_PER_CURVE; i++) {
        const t = i / STEPS_PER_CURVE
        const u = 1 - t
        xs.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3)
        ys.push(u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3)
      }
    } else {
      throw new Error('glyph path: coordinates before a command')
    }
  }
  if (xs.length < 2) throw new Error('glyph path: needs at least one segment')
  const cumulative = new Float64Array(xs.length)
  for (let i = 1; i < xs.length; i++) {
    cumulative[i] = at(cumulative, i - 1) + Math.hypot(at(xs, i) - at(xs, i - 1), at(ys, i) - at(ys, i - 1))
  }
  const length = at(cumulative, cumulative.length - 1)

  const pointAt = (s: number): GlyphPoint => {
    const target = Math.max(0, Math.min(length, s))
    let lo = 0
    let hi = cumulative.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (at(cumulative, mid) <= target) lo = mid
      else hi = mid
    }
    const span = at(cumulative, hi) - at(cumulative, lo)
    const k = span === 0 ? 0 : (target - at(cumulative, lo)) / span
    return {
      x: at(xs, lo) + (at(xs, hi) - at(xs, lo)) * k,
      y: at(ys, lo) + (at(ys, hi) - at(ys, lo)) * k,
    }
  }
  const angleAt = (s: number): number => {
    const a = pointAt(s - ANGLE_CHORD / 2)
    const b = pointAt(s + ANGLE_CHORD / 2)
    return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI
  }
  return { length, pointAt, angleAt }
}
