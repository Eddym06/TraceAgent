import { describe, expect, it } from 'vitest'
import { cellName, columnName, makeGrid, pointIn, regionOf, TARGET_CELL } from '../src/grid.ts'

describe('makeGrid', () => {
  it('cuts a 1280x800 viewport into an 8x5 board', () => {
    const grid = makeGrid(1280, 800)
    expect(grid).toMatchObject({ cols: 8, rows: 5, cellW: 160, cellH: 160 })
    expect(TARGET_CELL).toBe(160)
  })

  it('keeps at least 2x2 cells on a tiny viewport', () => {
    expect(makeGrid(100, 100)).toMatchObject({ cols: 2, rows: 2, cellW: 50, cellH: 50 })
  })

  it('caps the board at 26 columns and 40 rows', () => {
    expect(makeGrid(100_000, 100_000)).toMatchObject({ cols: 26, rows: 40 })
  })
})

describe('names', () => {
  it('names columns from A and cells with a one-based row', () => {
    expect(columnName(0)).toBe('A')
    expect(columnName(25)).toBe('Z')
    expect(cellName(2, 3)).toBe('C4')
  })
})

describe('regionOf', () => {
  const grid = makeGrid(1280, 800)

  it('resolves one cell to its pixel box', () => {
    expect(regionOf('C4', grid)).toEqual({ x: 320, y: 480, w: 160, h: 160 })
  })

  it('accepts lower case and surrounding spaces', () => {
    expect(regionOf(' c4 ', grid)).toEqual(regionOf('C4', grid))
  })

  it('resolves a range whichever corner comes first', () => {
    expect(regionOf('B2:D3', grid)).toEqual({ x: 160, y: 160, w: 480, h: 320 })
    expect(regionOf('D3:B2', grid)).toEqual(regionOf('B2:D3', grid))
  })

  it.each(['', 'C', '44', 'C4x', 'AA1', 'C123'])('rejects "%s" as a cell name', (ref) => {
    expect(() => regionOf(ref, grid)).toThrow(/is not a cell name/)
  })

  it.each(['I1', 'A6', 'A0', 'B2:Z9'])('rejects "%s" as outside the board', (ref) => {
    expect(() => regionOf(ref, grid)).toThrow(/outside the board \(columns A-H, rows 1-5\)/)
  })
})

describe('pointIn', () => {
  const grid = makeGrid(1280, 800)

  it('defaults to the middle of the cell', () => {
    expect(pointIn('C4', grid)).toEqual({ x: 400, y: 560 })
  })

  it('honours fractional offsets and clamps them into the cell', () => {
    expect(pointIn('C4', grid, 0, 1)).toEqual({ x: 320, y: 640 })
    expect(pointIn('C4', grid, -5, 9)).toEqual({ x: 320, y: 640 })
  })

  it('refuses a range as a click target', () => {
    expect(() => pointIn('B2:D3', grid)).toThrow(/single cell, not a range/)
  })
})
