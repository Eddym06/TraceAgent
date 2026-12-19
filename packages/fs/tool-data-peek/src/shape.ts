/**
 * The shape of parsed JSON or YAML data: which keys appear, with which types, how often, and how
 * long the arrays are, merged over every value seen so the whole structure fits in a few lines.
 * @module @eddym06/traceagent-tool-data-peek/shape
 */

/** One kind of value. */
export type Kind = 'null' | 'boolean' | 'integer' | 'number' | 'string' | 'array' | 'object'

/** The merged shape of every value seen at one place in the data. */
export interface Shape {
  /** Values seen here. */
  seen: number
  /** How many values of each kind. */
  kinds: Map<Kind, number>
  /** Keys of the objects seen, in first-seen order; undefined once there are too many to list (a map keyed by ids). */
  keys?: Map<string, Shape> | undefined
  /** The merged shape of every value of an object with too many keys to list. */
  values?: Shape
  /** Most distinct keys one object here had, once the keys stopped being listed. */
  mapKeys: number
  /** The merged shape of every array item. */
  items?: Shape
  /** Shortest and longest array. */
  minLength: number
  maxLength: number
  /** First string or number seen, for an example. */
  example?: string | undefined
}

/**
 * Creates an empty shape.
 * @returns a shape with nothing seen
 */
export const emptyShape = (): Shape => ({ seen: 0, kinds: new Map(), mapKeys: 0, minLength: Infinity, maxLength: 0 })

/**
 * The kind of one parsed value.
 * @param value - the value
 * @returns its kind
 */
export function kindOf(value: unknown): Kind {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return value instanceof Date ? 'string' : 'object'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number' || typeof value === 'bigint') return Number.isInteger(value) || typeof value === 'bigint' ? 'integer' : 'number'
  return 'string'
}

/**
 * Merges one value into a shape.
 * @param shape - the shape to grow
 * @param value - the parsed value
 * @param maxKeys - most distinct keys listed before an object is treated as a map
 * @param depth - levels still followed; below that only the kind is counted
 */
export function addValue(shape: Shape, value: unknown, maxKeys: number, depth: number): void {
  const kind = kindOf(value)
  shape.seen += 1
  shape.kinds.set(kind, (shape.kinds.get(kind) ?? 0) + 1)
  if (kind === 'string' || kind === 'integer' || kind === 'number' || kind === 'boolean') {
    if (shape.example === undefined) shape.example = value instanceof Date ? value.toISOString() : String(value)
    return
  }
  if (depth <= 0) return
  if (kind === 'array') {
    const array = value as unknown[]
    shape.minLength = Math.min(shape.minLength, array.length)
    shape.maxLength = Math.max(shape.maxLength, array.length)
    const items = shape.items ??= emptyShape()
    for (const item of array) addValue(items, item, maxKeys, depth - 1)
    return
  }
  if (kind !== 'object') return
  const entries = Object.entries(value as Record<string, unknown>)
  if (shape.values === undefined) {
    const keys = shape.keys ??= new Map<string, Shape>()
    for (const [key] of entries) if (!keys.has(key)) keys.set(key, emptyShape())
    if (keys.size <= maxKeys) {
      for (const [key, child] of entries) addValue(keys.get(key) as Shape, child, maxKeys, depth - 1)
      return
    }
    // Too many keys to list: from here on the object is a map; every value seen so far is merged.
    const values = emptyShape()
    for (const child of keys.values()) mergeShape(values, child)
    shape.values = values
    shape.mapKeys = keys.size
    shape.keys = undefined
    for (const [, child] of entries) addValue(values, child, maxKeys, depth - 1)
    return
  }
  shape.mapKeys = Math.max(shape.mapKeys, entries.length)
  for (const [, child] of entries) addValue(shape.values, child, maxKeys, depth - 1)
}

/**
 * Merges one shape into another, as when a map's listed keys are folded into one value shape.
 * @param into - the shape that grows
 * @param from - the shape merged in
 */
export function mergeShape(into: Shape, from: Shape): void {
  into.seen += from.seen
  for (const [kind, count] of from.kinds) into.kinds.set(kind, (into.kinds.get(kind) ?? 0) + count)
  into.example ??= from.example
  into.minLength = Math.min(into.minLength, from.minLength)
  into.maxLength = Math.max(into.maxLength, from.maxLength)
  into.mapKeys = Math.max(into.mapKeys, from.mapKeys)
  if (from.items !== undefined) mergeShape(into.items ??= emptyShape(), from.items)
  if (from.values !== undefined) mergeShape(into.values ??= emptyShape(), from.values)
  if (from.keys !== undefined) {
    const keys = into.keys ??= new Map<string, Shape>()
    for (const [key, child] of from.keys) {
      const existing = keys.get(key)
      if (existing === undefined) keys.set(key, child)
      else mergeShape(existing, child)
    }
  }
}

const KIND_ORDER: readonly Kind[] = ['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']

/** Options for {@link renderShape}. */
export interface RenderOptions {
  /** Most characters of an example value. */
  readonly exampleChars: number
}

const quoteExample = (example: string, kinds: Map<Kind, number>, max: number): string => {
  const cut = example.length > max ? `${example.slice(0, max)}…` : example
  return kinds.has('string') ? JSON.stringify(cut) : cut
}

/**
 * One line's description of a shape: its kinds, an array's length and item kinds, an example.
 * @param shape - the shape
 * @param options - rendering limits
 * @returns the description, such as `array[3–12] of object` or `string, e.g. "abc"`
 */
export function describeShape(shape: Shape, options: RenderOptions): string {
  const kinds = KIND_ORDER.filter(kind => shape.kinds.has(kind))
  const parts = kinds.map((kind) => {
    if (kind === 'array') {
      const length = shape.minLength === Infinity
        ? ''
        : shape.minLength === shape.maxLength ? `[${String(shape.maxLength)}]` : `[${String(shape.minLength)}–${String(shape.maxLength)}]`
      const items = shape.items === undefined || shape.items.seen === 0 ? '' : ` of ${describeShape(shape.items, options)}`
      return `array${length}${items}`
    }
    if (kind === 'object' && shape.values !== undefined) return `object with up to ${String(shape.mapKeys)} keys`
    return kind
  })
  const text = parts.join(' | ')
  const scalarOnly = kinds.every(kind => kind !== 'array' && kind !== 'object')
  return scalarOnly && shape.example !== undefined ? `${text}, e.g. ${quoteExample(shape.example, shape.kinds, options.exampleChars)}` : text
}

/** Options for {@link shapeLines}. */
export interface LineOptions extends RenderOptions {
  /** Most lines returned; the rest are counted. */
  readonly maxLines: number
}

/**
 * The shape as an indented tree, one line per key.
 * @param shape - the root shape
 * @param label - the root's name
 * @param options - rendering limits
 * @returns the lines, and how many were left out
 */
export function shapeLines(shape: Shape, label: string, options: LineOptions): { lines: string[]; omitted: number } {
  const lines: string[] = []
  let omitted = 0
  const push = (line: string): void => {
    if (lines.length < options.maxLines) lines.push(line)
    else omitted += 1
  }
  const children = (node: Shape, indent: string): void => {
    // An array's object items are listed under the array, one level deeper.
    const objects = node.items !== undefined && node.items.kinds.has('object') ? node.items : undefined
    const target = node.kinds.has('object') ? node : objects
    if (target === undefined) return
    const objectCount = target.kinds.get('object') as number
    if (target.values !== undefined) {
      push(`${indent}<each value>: ${describeShape(target.values, options)}`)
      children(target.values, `${indent}  `)
    }
    for (const [key, child] of target.keys ?? []) {
      const optional = child.seen < objectCount ? '?' : ''
      const share = optional === '' ? '' : `, in ${String(Math.round(child.seen / objectCount * 100))}%`
      push(`${indent}${key}${optional}: ${describeShape(child, options)}${share}`)
      children(child, `${indent}  `)
    }
  }
  push(`${label}: ${describeShape(shape, options)}`)
  children(shape, '  ')
  return { lines, omitted }
}
