/**
 * Source Map v3 reading: find a generated file's map, decode its mappings, and map a generated
 * position back to the original source.
 * @module @eddym06/traceagent-tool-trace-resolve/source-map
 */

/** A parsed Source Map v3, or an index map of sections. */
export interface SourceMap {
  readonly sources?: readonly (string | null)[]
  readonly sourceRoot?: string
  readonly names?: readonly string[]
  readonly mappings?: string
  readonly sourcesContent?: readonly (string | null)[]
  readonly sections?: readonly { readonly offset: { readonly line: number; readonly column: number }; readonly map: SourceMap }[]
}

/** A position in an original source. */
export interface OriginalPosition {
  /** The source as the map names it, with the map's `sourceRoot` joined. */
  readonly source: string
  /** 1-based line. */
  readonly line: number
  /** 1-based column. */
  readonly column: number
  /** The original name at that position, when the map records one. */
  readonly name?: string
  /** The source text the map carries for it, when it carries one. */
  readonly content?: string
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * Decode one Base64 VLQ segment.
 * @param segment - the segment text.
 * @returns its numbers.
 */
export function decodeVlq(segment: string): number[] {
  const values: number[] = []
  let value = 0
  let shift = 0
  for (const char of segment) {
    const digit = BASE64.indexOf(char)
    if (digit < 0) throw new Error(`invalid character ${char} in source map mappings`)
    value += (digit & 31) << shift
    if ((digit & 32) === 0) {
      values.push((value & 1) === 1 ? -(value >>> 1) : value >>> 1)
      value = 0
      shift = 0
    } else {
      shift += 5
    }
  }
  return values
}

/** One decoded mapping on a generated line. */
export interface Mapping {
  readonly column: number
  readonly source?: number
  readonly line?: number
  readonly sourceColumn?: number
  readonly name?: number
}

/**
 * Decode the mappings of the generated lines up to one line.
 * @param mappings - the map's `mappings` field.
 * @param upTo - the last generated line wanted, 0-based.
 * @returns the mappings of that line, in column order.
 */
export function lineMappings(mappings: string, upTo: number): Mapping[] {
  let source = 0
  let line = 0
  let sourceColumn = 0
  let name = 0
  const lines = mappings.split(';')
  let found: Mapping[] = []
  for (let index = 0; index <= upTo && index < lines.length; index++) {
    let column = 0
    const current: Mapping[] = []
    for (const segment of (lines[index] as string).split(',')) {
      if (segment === '') continue
      const values = decodeVlq(segment)
      column += values[0] ?? 0
      if (values.length < 4) {
        current.push({ column })
        continue
      }
      source += values[1] as number
      line += values[2] as number
      sourceColumn += values[3] as number
      const mapping: { -readonly [K in keyof Mapping]: Mapping[K] } = { column, source, line, sourceColumn }
      if (values.length >= 5) {
        name += values[4] as number
        mapping.name = name
      }
      current.push(mapping)
    }
    if (index === upTo) found = current.sort((a, b) => a.column - b.column)
  }
  return found
}

/**
 * Map a generated position back to its original source.
 * @param map - the source map.
 * @param line - generated 1-based line.
 * @param column - generated 1-based column; without one the line's first mapped segment is used.
 * @returns the original position, or undefined when the map has no source for it.
 */
export function originalPosition(map: SourceMap, line: number, column: number | undefined): OriginalPosition | undefined {
  if (map.sections !== undefined) {
    const before = map.sections.filter(section => section.offset.line < line - 1
      || (section.offset.line === line - 1 && (column === undefined || section.offset.column <= column - 1)))
    const section = before.at(-1)
    if (section === undefined) return undefined
    const sectionColumn = column === undefined || section.offset.line !== line - 1 ? column : column - section.offset.column
    return originalPosition(section.map, line - section.offset.line, sectionColumn)
  }
  const segments = lineMappings(map.mappings ?? '', line - 1).filter(segment => segment.source !== undefined)
  const wanted = column === undefined ? undefined : column - 1
  const segment = wanted === undefined
    ? segments[0]
    : segments.filter(item => item.column <= wanted).at(-1) ?? segments[0]
  if (segment?.source === undefined) return undefined
  const name = map.sources?.[segment.source]
  if (name === undefined || name === null) return undefined
  const root = map.sourceRoot === undefined || map.sourceRoot === '' ? '' : map.sourceRoot.replace(/\/?$/, '/')
  const result: { -readonly [K in keyof OriginalPosition]: OriginalPosition[K] } = {
    source: name.startsWith('/') || /^[a-z][\w+.-]*:/i.test(name) ? name : `${root}${name}`,
    line: (segment.line as number) + 1,
    column: (segment.sourceColumn as number) + 1,
  }
  const original = segment.name === undefined ? undefined : map.names?.[segment.name]
  if (original !== undefined) result.name = original
  const content = map.sourcesContent?.[segment.source]
  if (typeof content === 'string') result.content = content
  return result
}

/**
 * The source map a generated file points to with its last `sourceMappingURL` comment.
 * @param text - the generated file's text.
 * @returns the reference (a data URL or a path relative to the file), or undefined.
 */
export function sourceMapReference(text: string): string | undefined {
  const matches = [...text.matchAll(/(?:\/\/|\/\*)[#@]\s*sourceMappingURL=([^\s*]+)/g)]
  return matches.at(-1)?.[1]
}

/**
 * Read the JSON of an inline `data:` source map.
 * @param reference - the reference.
 * @returns the JSON text, or undefined when the reference is not a data URL.
 */
export function inlineMap(reference: string): string | undefined {
  const match = /^data:application\/json[^,]*?(;base64)?,(.*)$/.exec(reference)
  if (match === null) return undefined
  return match[1] === undefined ? decodeURIComponent(match[2] as string) : Buffer.from(match[2] as string, 'base64').toString('utf8')
}

/**
 * Parse a source map's JSON.
 * @param text - the JSON text.
 * @returns the map, or undefined when the text is not a source map.
 */
export function parseSourceMap(text: string): SourceMap | undefined {
  try {
    const value = JSON.parse(text.replace(/^\)\]\}'[^\n]*\n/, '')) as unknown
    if (typeof value !== 'object' || value === null) return undefined
    const map = value as SourceMap
    return typeof map.mappings === 'string' || Array.isArray(map.sections) ? map : undefined
  } catch {
    // Text that is not JSON is not a source map.
    return undefined
  }
}
