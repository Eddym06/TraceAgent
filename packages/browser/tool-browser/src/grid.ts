/**
 * Coarse-to-fine screen addressing. The viewport is cut into lettered columns
 * and numbered rows ("C4"), so a model that can only see pixels can still say
 * where to act, and can zoom into a region before acting. Cells are around
 * {@link TARGET_CELL} px so a 1280x800 viewport is an 8x5 board.
 * @module @eddym06/traceagent-tool-browser/src/grid
 */

/** Preferred cell edge in CSS pixels. */
export const TARGET_CELL = 160

/** The board laid over one viewport. */
export interface Grid {
  readonly cols: number
  readonly rows: number
  readonly width: number
  readonly height: number
  readonly cellW: number
  readonly cellH: number
}

/** A rectangle in viewport CSS pixels. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/**
 * Build the board for a viewport.
 * @param width - viewport width in CSS pixels.
 * @param height - viewport height in CSS pixels.
 * @returns the grid.
 */
export function makeGrid(width: number, height: number): Grid {
  const cols = Math.max(2, Math.min(26, Math.round(width / TARGET_CELL)))
  const rows = Math.max(2, Math.min(40, Math.round(height / TARGET_CELL)))
  return { cols, rows, width, height, cellW: width / cols, cellH: height / rows }
}

/**
 * Name of a column: A..Z.
 * @param col - zero-based column.
 * @returns its letter.
 */
export function columnName(col: number): string {
  return String.fromCharCode(65 + col)
}

/**
 * Name of one cell.
 * @param col - zero-based column.
 * @param row - zero-based row.
 * @returns for example "C4".
 */
export function cellName(col: number, row: number): string {
  return `${columnName(col)}${String(row + 1)}`
}

function parseOne(text: string, grid: Grid): { col: number; row: number } {
  const match = /^([A-Za-z])(\d{1,2})$/.exec(text.trim())
  if (match === null) throw new Error(`"${text}" is not a cell name; use a column letter and a row number such as "C4"`)
  const col = (match[1] as string).toUpperCase().charCodeAt(0) - 65
  const row = Number(match[2]) - 1
  if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) {
    throw new Error(`cell "${text}" is outside the board (columns A-${columnName(grid.cols - 1)}, rows 1-${String(grid.rows)})`)
  }
  return { col, row }
}

/**
 * Resolve "C4" or a range such as "B2:D3" to a pixel rectangle.
 * @param ref - the cell or range.
 * @param grid - the board.
 * @returns the covered region.
 */
export function regionOf(ref: string, grid: Grid): Region {
  const parts = ref.split(':')
  const a = parseOne(parts[0] as string, grid)
  const b = parts[1] === undefined ? a : parseOne(parts[1], grid)
  const c0 = Math.min(a.col, b.col)
  const c1 = Math.max(a.col, b.col)
  const r0 = Math.min(a.row, b.row)
  const r1 = Math.max(a.row, b.row)
  return {
    x: Math.round(c0 * grid.cellW),
    y: Math.round(r0 * grid.cellH),
    w: Math.round((c1 - c0 + 1) * grid.cellW),
    h: Math.round((r1 - r0 + 1) * grid.cellH),
  }
}

/**
 * The point inside a cell, given fractional offsets.
 * @param ref - a single cell such as "C4".
 * @param grid - the board.
 * @param fx - 0 (left) to 1 (right); defaults to the middle.
 * @param fy - 0 (top) to 1 (bottom); defaults to the middle.
 * @returns viewport coordinates.
 */
export function pointIn(ref: string, grid: Grid, fx = 0.5, fy = 0.5): { x: number; y: number } {
  if (ref.includes(':')) throw new Error('a click target must be a single cell, not a range; zoom into the range first, then pick one cell')
  const region = regionOf(ref, grid)
  const clamp = (value: number): number => Math.min(1, Math.max(0, value))
  return { x: Math.round(region.x + region.w * clamp(fx)), y: Math.round(region.y + region.h * clamp(fy)) }
}
