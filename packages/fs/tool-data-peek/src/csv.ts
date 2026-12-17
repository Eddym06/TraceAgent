/**
 * Delimited text (CSV, TSV, semicolon- or pipe-separated) read as a stream: the delimiter, the
 * header, each column's types, and the row count, without holding the whole file.
 * @module @eddym06/traceagent-tool-data-peek/csv
 */

const DELIMITERS = [',', '\t', ';', '|'] as const

/**
 * Guesses the delimiter from the first lines: the candidate that splits them into the same number
 * of fields, more than one, most often.
 * @param sample - the start of the file
 * @returns the delimiter, a comma when nothing else fits
 */
export function sniffDelimiter(sample: string): string {
  const lines = sample.split(/\r?\n/).filter(line => line.length > 0).slice(0, 10)
  let best = ','
  let bestScore = 0
  for (const delimiter of DELIMITERS) {
    const counts = lines.map(line => splitLine(line, delimiter).length)
    const first = counts[0] ?? 1
    if (first < 2) continue
    const score = counts.filter(count => count === first).length * 100 + first
    if (score > bestScore) {
      best = delimiter
      bestScore = score
    }
  }
  return best
}

/**
 * Splits one line (with no line break inside quotes) into fields, for sniffing.
 * @param line - the line
 * @param delimiter - the field separator
 * @returns the fields
 */
export function splitLine(line: string, delimiter: string): string[] {
  const parser = new CsvParser(delimiter)
  const rows = [...parser.push(line), ...parser.end()]
  return rows[0] ?? ['']
}

/** A streaming parser for RFC 4180 style delimited text: quoted fields may hold delimiters, quotes ("") and line breaks. */
export class CsvParser {
  private field = ''
  private row: string[] = []
  private quoted = false
  private afterQuote = false
  private pendingCr = false
  private started = false

  /**
   * @param delimiter - the field separator
   */
  constructor(private readonly delimiter: string) {}

  /**
   * Feeds a chunk.
   * @param chunk - the next part of the text
   * @returns the rows completed by this chunk
   */
  push(chunk: string): string[][] {
    const rows: string[][] = []
    for (const char of chunk) {
      if (this.pendingCr) {
        this.pendingCr = false
        if (char === '\n') continue
      }
      if (this.quoted) {
        if (char === '"') {
          this.quoted = false
          this.afterQuote = true
        } else {
          this.field += char
        }
        continue
      }
      if (char === '"') {
        // A quote right after a closing quote is an escaped quote; at a field's start it opens quoting.
        if (this.afterQuote) this.field += '"'
        if (this.afterQuote || this.field.length === 0) this.quoted = true
        else this.field += char
        this.afterQuote = false
        this.started = true
        continue
      }
      this.afterQuote = false
      if (char === this.delimiter) {
        this.row.push(this.field)
        this.field = ''
        this.started = true
      } else if (char === '\n' || char === '\r') {
        this.pendingCr = char === '\r'
        rows.push(this.finishRow())
      } else {
        this.field += char
        this.started = true
      }
    }
    return rows
  }

  /**
   * Ends the input.
   * @returns the last row when the text did not end with a line break
   */
  end(): string[][] {
    return this.started || this.row.length > 0 ? [this.finishRow()] : []
  }

  private finishRow(): string[] {
    const row = [...this.row, this.field]
    this.row = []
    this.field = ''
    this.quoted = false
    this.afterQuote = false
    this.started = false
    return row
  }
}

/** The type a text cell reads as. */
export type CellType = 'empty' | 'integer' | 'number' | 'boolean' | 'date' | 'text'

/**
 * What a cell's text reads as.
 * @param text - the cell
 * @returns its type
 */
export function cellType(text: string): CellType {
  const value = text.trim()
  if (value.length === 0) return 'empty'
  if (/^[-+]?\d+$/.test(value)) return 'integer'
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(value)) return 'number'
  if (/^(?:true|false)$/i.test(value)) return 'boolean'
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return 'date'
  return 'text'
}

/** What is known about one column. */
export interface ColumnStats {
  readonly name: string
  readonly types: Map<CellType, number>
  /** Distinct values, up to a limit; undefined once there are more. */
  distinct?: Set<string> | undefined
  min?: number
  max?: number
  example?: string
}

/** Tracks the columns of a delimited file. */
export class ColumnTracker {
  /** The tracked columns, in header order. */
  readonly columns: ColumnStats[]

  /**
   * @param names - column names
   * @param distinctLimit - most distinct values tracked per column
   */
  constructor(names: readonly string[], private readonly distinctLimit: number) {
    this.columns = names.map(name => ({ name, types: new Map(), distinct: new Set() }))
  }

  /**
   * Adds one data row; cells beyond the header are ignored.
   * @param row - the cells
   */
  add(row: readonly string[]): void {
    this.columns.forEach((column, index) => {
      const text = row[index] ?? ''
      const type = cellType(text)
      column.types.set(type, (column.types.get(type) ?? 0) + 1)
      if (type === 'empty') return
      column.example ??= text
      if (type === 'integer' || type === 'number') {
        const value = Number(text)
        column.min = column.min === undefined ? value : Math.min(column.min, value)
        column.max = column.max === undefined ? value : Math.max(column.max, value)
      }
      if (column.distinct !== undefined) {
        column.distinct.add(text)
        if (column.distinct.size > this.distinctLimit) column.distinct = undefined
      }
    })
  }
}

/**
 * Whether the first row looks like a header: every cell filled and none a number or a date.
 * @param row - the first row
 * @returns true for a header
 */
export function looksLikeHeader(row: readonly string[]): boolean {
  return row.length > 0 && row.every(cell => cellType(cell) === 'text' || cellType(cell) === 'boolean')
}

/**
 * One line describing a column: its types with shares, numeric range, few distinct values.
 * @param column - the column
 * @param rows - data rows seen
 * @param exampleChars - most characters of an example
 * @returns the description
 */
export function describeColumn(column: ColumnStats, rows: number, exampleChars: number): string {
  const filled = [...column.types].filter(([type]) => type !== 'empty').sort((a, b) => b[1] - a[1])
  const empty = column.types.get('empty') ?? 0
  const types = filled.length === 0
    ? 'empty'
    : filled.map(([type, count]) => filled.length === 1 ? type : `${type} ${String(Math.round(count / (rows - empty) * 100))}%`).join(', ')
  const parts = [types]
  if (empty > 0 && filled.length > 0) parts.push(`${String(empty)} empty`)
  if (column.min !== undefined && column.max !== undefined) parts.push(`${String(column.min)} to ${String(column.max)}`)
  const distinct = column.distinct
  if (distinct !== undefined && distinct.size > 0 && distinct.size <= 6 && rows - empty > distinct.size * 2) {
    parts.push(`values: ${[...distinct].map(value => JSON.stringify(value)).join(', ')}`)
  } else if (column.example !== undefined) {
    const example = column.example.length > exampleChars ? `${column.example.slice(0, exampleChars)}…` : column.example
    parts.push(`e.g. ${JSON.stringify(example)}`)
  }
  return parts.join('; ')
}
