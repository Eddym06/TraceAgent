import { describe, expect, it } from 'vitest'
import { buildEdgeGlow, buildLensMap } from '../src/client/skeleton/glass-lens.ts'

const at = (data: Uint8ClampedArray, width: number, x: number, y: number) => {
  const i = (y * width + x) * 4
  return { r: data[i] ?? -1, g: data[i + 1] ?? -1, b: data[i + 2] ?? -1, a: data[i + 3] ?? -1 }
}

describe('buildLensMap', () => {
  const w = 120
  const h = 60
  const map = buildLensMap(w, h, 20, 16)

  it('leaves the middle of the pane unshifted', () => {
    expect(at(map, w, 60, 30)).toEqual({ r: 128, g: 128, b: 128, a: 255 })
  })

  it('shifts each straight edge toward the interior', () => {
    const left = at(map, w, 0, 30)
    const right = at(map, w, w - 1, 30)
    const top = at(map, w, 60, 0)
    const bottom = at(map, w, 60, h - 1)
    expect(left.r).toBeGreaterThan(128)
    expect(right.r).toBeLessThan(128)
    expect(top.g).toBeGreaterThan(128)
    expect(bottom.g).toBeLessThan(128)
    expect(left.g).toBe(128)
    expect(top.r).toBe(128)
  })

  it('shifts less the deeper the pixel sits in the bezel', () => {
    expect(at(map, w, 0, 30).r).toBeGreaterThan(at(map, w, 6, 30).r)
    expect(at(map, w, 6, 30).r).toBeGreaterThan(at(map, w, 12, 30).r)
    expect(at(map, w, 16, 30).r).toBe(128)
  })

  it('points the corner shift along the diagonal', () => {
    const corner = at(map, w, 8, 8)
    expect(corner.r).toBeGreaterThan(128)
    expect(corner.g).toBeGreaterThan(128)
  })

  it('clamps an oversized radius to a pill', () => {
    const pill = buildLensMap(80, 40, 999, 14)
    expect(at(pill, 80, 40, 20)).toEqual({ r: 128, g: 128, b: 128, a: 255 })
    expect(at(pill, 80, 0, 20).r).toBeGreaterThan(128)
  })
})

describe('buildEdgeGlow', () => {
  const w = 100
  const h = 50
  const glow = buildEdgeGlow(w, h, 16, 20, 0.3)
  const alpha = (x: number, y: number) => glow[(y * w + x) * 4 + 3] ?? -1

  it('is white and clear in the middle', () => {
    expect(alpha(50, 25)).toBe(0)
    expect(glow[(25 * w + 50) * 4]).toBe(255)
  })

  it('fades from the edge inward without a hard line', () => {
    expect(alpha(0, 25)).toBeGreaterThan(alpha(5, 25))
    expect(alpha(5, 25)).toBeGreaterThan(alpha(12, 25))
    expect(alpha(0, 25)).toBeLessThanOrEqual(255 * 0.3)
    expect(alpha(20, 25)).toBe(0)
  })
})
