/**
 * Pixel comparison of two decoded images: which pixels changed, grouped into regions.
 * @module
 */

/** A decoded image: 8-bit RGBA pixels, row by row. */
export interface RawImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** One area of changed pixels. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** Changed pixels inside it. */
  readonly pixels: number
  /** Mean color of the changed pixels in the expected image, as `#rrggbb`. */
  readonly before: string
  /** Mean color of the changed pixels in the actual image, as `#rrggbb`. */
  readonly after: string
}

/** What changed between the two images. */
export interface Comparison {
  /** Pixels compared: the area both images share. */
  readonly compared: number
  readonly changed: number
  /** Regions, the most changed pixels first. */
  readonly regions: readonly Region[]
}

/** How pixels are compared and grouped. */
export interface CompareOptions {
  /** A pixel changed when one of its channels moved by more than this, out of 255. */
  readonly threshold: number
  /** Changed pixels closer than this, in pixels, belong to one region. */
  readonly mergeDistance: number
}

/** The running totals of one grid cell or one region. */
interface Cell {
  minX: number
  minY: number
  maxX: number
  maxY: number
  pixels: number
  readonly before: [number, number, number]
  readonly after: [number, number, number]
}

function hex(sum: readonly number[], count: number): string {
  return `#${sum.map(value => Math.round(value / count).toString(16).padStart(2, '0')).join('')}`
}

function addTo(target: Cell, source: Cell): void {
  target.minX = Math.min(target.minX, source.minX)
  target.minY = Math.min(target.minY, source.minY)
  target.maxX = Math.max(target.maxX, source.maxX)
  target.maxY = Math.max(target.maxY, source.maxY)
  target.pixels += source.pixels
  for (let channel = 0; channel < 3; channel++) {
    target.before[channel] = (target.before[channel] as number) + (source.before[channel] as number)
    target.after[channel] = (target.after[channel] as number) + (source.after[channel] as number)
  }
}

/**
 * Compare two images over the area they share. Changed pixels are put in a grid of
 * `mergeDistance` cells, and touching cells, corners included, form one region.
 * @param expected - the reference image.
 * @param actual - the new image.
 * @param options - the threshold and the merge distance.
 * @returns the changed pixel count and the regions.
 */
export function compareImages(expected: RawImage, actual: RawImage, options: CompareOptions): Comparison {
  const width = Math.min(expected.width, actual.width)
  const height = Math.min(expected.height, actual.height)
  const size = Math.max(1, options.mergeDistance)
  const columns = Math.ceil(width / size)
  const cells = new Map<number, Cell>()
  let changed = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const left = (y * expected.width + x) * 4
      const right = (y * actual.width + x) * 4
      let delta = 0
      for (let channel = 0; channel < 4; channel++) {
        delta = Math.max(delta, Math.abs((expected.data[left + channel] as number) - (actual.data[right + channel] as number)))
      }
      if (delta <= options.threshold) continue
      changed++
      const key = Math.floor(y / size) * columns + Math.floor(x / size)
      let cell = cells.get(key)
      if (cell === undefined) {
        cell = { minX: x, minY: y, maxX: x, maxY: y, pixels: 0, before: [0, 0, 0], after: [0, 0, 0] }
        cells.set(key, cell)
      }
      addTo(cell, {
        minX: x, minY: y, maxX: x, maxY: y, pixels: 1,
        before: [expected.data[left] as number, expected.data[left + 1] as number, expected.data[left + 2] as number],
        after: [actual.data[right] as number, actual.data[right + 1] as number, actual.data[right + 2] as number],
      })
    }
  }

  const parent = new Map<number, number>([...cells.keys()].map(key => [key, key]))
  const find = (key: number): number => {
    let root = key
    while (parent.get(root) !== root) root = parent.get(root) as number
    parent.set(key, root)
    return root
  }
  for (const key of cells.keys()) {
    const column = key % columns
    for (const [dx, dy] of [[1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
      const neighbour = key + dy * columns + dx
      if (column + dx < 0 || column + dx >= columns || !cells.has(neighbour)) continue
      parent.set(find(neighbour), find(key))
    }
  }
  const groups = new Map<number, Cell>()
  for (const [key, cell] of cells) {
    const root = find(key)
    const group = groups.get(root)
    if (group === undefined) groups.set(root, { ...cell, before: [...cell.before], after: [...cell.after] })
    else addTo(group, cell)
  }
  const regions = [...groups.values()]
    .map(group => ({
      x: group.minX,
      y: group.minY,
      width: group.maxX - group.minX + 1,
      height: group.maxY - group.minY + 1,
      pixels: group.pixels,
      before: hex(group.before, group.pixels),
      after: hex(group.after, group.pixels),
    }))
    .sort((left, right) => right.pixels - left.pixels || left.y - right.y || left.x - right.x)
  return { compared: width * height, changed, regions }
}
