/**
 * Model-facing `data_peek`: the structure of a big JSON, JSON Lines, YAML, CSV, or SQLite file
 * (keys and types, row counts, a few sample rows) without loading the file into the context, and a
 * bounded description of a WebAssembly module or another binary file.
 * @module @eddym06/traceagent-tool-data-peek
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { defineTool } from '@eddym06/traceagent-tools'
import type { FileSystem, FsTarget } from '@eddym06/traceagent-fs'
import type {} from '@eddym06/traceagent-session'
import type {} from '@eddym06/traceagent-system-prompt'
import { sessionWorkspacePath } from '@eddym06/traceagent-workspace-branch-view'
import { parseAllDocuments } from 'yaml'
import { ColumnTracker, CsvParser, describeColumn, looksLikeHeader, sniffDelimiter } from './csv.ts'
import { addValue, emptyShape, kindOf, shapeLines } from './shape.ts'
import type { Shape } from './shape.ts'
import { PageLimitError, SQLITE_MAGIC, SqliteFile, tableColumns } from './sqlite.ts'
import type { SchemaEntry, SqliteValue, TableColumn } from './sqlite.ts'
import { byteOffset, byteStats, executableFacts, hexDump, identify, looksBinary } from './binary.ts'
import { isWasm, readWasm } from './wasm.ts'
import type { WasmModule } from './wasm.ts'

export { cellType, ColumnTracker, CsvParser, describeColumn, looksLikeHeader, sniffDelimiter, splitLine } from './csv.ts'
export type { CellType, ColumnStats } from './csv.ts'
export { addValue, describeShape, emptyShape, kindOf, mergeShape, shapeLines } from './shape.ts'
export type { Kind, LineOptions, RenderOptions, Shape } from './shape.ts'
export { decodeRecord, PageLimitError, readVarint, SQLITE_MAGIC, SqliteFile, tableColumns } from './sqlite.ts'
export type { ReadRange, RowCount, SchemaEntry, SqliteValue, TableColumn } from './sqlite.ts'
export { byteOffset, byteStats, executableFacts, hexDump, identify, looksBinary } from './binary.ts'
export type { BinaryKind, ByteStats } from './binary.ts'
export { functionTypes, isWasm, limits, memoryText, readImports, readWasm, SECTION_NAMES, valueType, WASM_MAGIC, WasmCursor } from './wasm.ts'
export type { ExternKind, WasmExport, WasmImport, WasmModule, WasmSection } from './wasm.ts'

export const name = 'tool-data-peek'
export const inject = ['tools', 'systemPrompt', 'fs']

/** Configuration for `data_peek`. */
export interface Config {
  /** Sample rows shown unless the call asks for another number. */
  sampleRows?: number
  /** Most sample rows a call may ask for. */
  maxRows?: number
  /** Most lines of structure shown; the rest are counted. */
  maxLines?: number
  /** Levels of nesting followed in JSON and YAML. */
  maxDepth?: number
  /** Most distinct keys listed for one object; an object with more is shown as a map. */
  maxKeys?: number
  /** Most characters of an example value or a table cell. */
  exampleChars?: number
  /** Most characters of one sample row. */
  sampleChars?: number
  /** Largest JSON or YAML file, or WebAssembly section, parsed whole, in bytes. JSON Lines, CSV, and SQLite are read in parts. */
  maxParseBytes?: number
  /** Most columns described for a CSV file or a table. */
  maxColumns?: number
  /** Most tables described for a database. */
  maxTables?: number
  /** Most database pages, or WebAssembly section headers, read in one call, which bounds the time spent on one file. */
  maxPageReads?: number
  /** Bytes shown in a binary file's hex dump. */
  hexBytes?: number
  /** Leading bytes of a binary file scanned for printable strings and entropy. */
  stringScanBytes?: number
  /** Most printable strings listed for a binary file. */
  maxStrings?: number
  /** Shortest run of printable characters counted as a string in a binary file. */
  minStringLength?: number
}

export const Config: z<Config> = z.object({
  sampleRows: z.natural().default(3),
  maxRows: z.natural().min(1).default(20),
  maxLines: z.natural().min(10).default(120),
  maxDepth: z.natural().min(1).default(8),
  maxKeys: z.natural().min(1).default(40),
  exampleChars: z.natural().min(10).default(60),
  sampleChars: z.natural().min(40).default(400),
  maxParseBytes: z.natural().min(1).default(64_000_000),
  maxColumns: z.natural().min(1).default(60),
  maxTables: z.natural().min(1).default(30),
  maxPageReads: z.natural().min(10).default(20_000),
  hexBytes: z.natural().min(16).default(256),
  stringScanBytes: z.natural().min(1).default(1_000_000),
  maxStrings: z.natural().default(20),
  minStringLength: z.natural().min(2).default(6),
})

/** The arguments the model passes. */
export interface DataPeekArgs {
  readonly path: string
  readonly at?: string
  readonly rows?: number
}

/** The result value. */
export interface DataPeekValue {
  /** The format read: json, jsonl, yaml, csv, sqlite, wasm, or binary. */
  format: string
  text: string
}

/** The system prompt section that tells the model when to call `data_peek`. */
export const SECTION = `## data_peek\n${[
  'Before you read a data file that may be large (JSON, JSON Lines, YAML, CSV or TSV, or a SQLite database), call data_peek on it instead of read:',
  'it returns the structure (keys and types, how often each key appears, array lengths, column types, tables and row counts) and a few sample rows.',
  'Pass at to look inside one part: a key path such as items[0].meta for JSON or YAML, or a table name for SQLite.',
  'For a WebAssembly module it lists the sections, imports, and exports with their signatures; for another binary file it names the format and shows executable header facts, printable strings, and a hex dump (at takes a byte offset).',
].join(' ')}`

/** The formats `data_peek` reads. */
export type DataFormat = 'json' | 'jsonl' | 'yaml' | 'csv' | 'tsv' | 'sqlite' | 'wasm' | 'binary'

const EXTENSIONS: Record<string, DataFormat> = {
  json: 'json', geojson: 'json', jsonl: 'jsonl', ndjson: 'jsonl', jsonlines: 'jsonl', yaml: 'yaml', yml: 'yaml',
  csv: 'csv', tsv: 'tsv', tab: 'tsv', sqlite: 'sqlite', sqlite3: 'sqlite', db: 'sqlite', db3: 'sqlite',
}

/**
 * The format a file is read as, from its first bytes and then its extension; a file that is neither a
 * data format nor text is read as `binary`.
 * @param path - the file path
 * @param head - the file's first bytes
 * @returns the format, or undefined for text in no data format
 */
export function detectFormat(path: string, head: Uint8Array): DataFormat | undefined {
  const start = new TextDecoder().decode(head.subarray(0, 16))
  if (start === SQLITE_MAGIC) return 'sqlite'
  if (isWasm(head)) return 'wasm'
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  const byName = extension === undefined ? undefined : EXTENSIONS[extension]
  if (byName !== undefined && byName !== 'sqlite') return byName
  const text = new TextDecoder().decode(head).replace(/^\uFEFF/, '').trimStart()
  if (text.startsWith('{') || text.startsWith('[')) return 'json'
  return looksBinary(head) || identify(head) !== undefined ? 'binary' : undefined
}

/**
 * Validates the arguments.
 * @param args - the arguments
 * @param maxRows - most sample rows
 */
export function validateDataPeekArgs(args: DataPeekArgs, maxRows: number): void {
  if (typeof args.path !== 'string' || args.path.trim().length === 0) throw new Error('path must name a file')
  if (args.at !== undefined && (typeof args.at !== 'string' || args.at.trim().length === 0)) throw new Error('at must be a key path, a table name, a WebAssembly list, or a byte offset')
  if (args.rows !== undefined && (!Number.isInteger(args.rows) || args.rows < 0 || args.rows > maxRows)) {
    throw new Error(`rows must be a whole number from 0 to ${String(maxRows)}`)
  }
}

/**
 * Splits a key path such as `items[0].meta`, `items.0.meta`, or `/items/0/meta` into its steps.
 * @param at - the path
 * @returns the steps
 */
export function pathSteps(at: string): string[] {
  return at.split(/[./[\]]/).map(step => step.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(step => step.length > 0)
}

/**
 * Follows a key path into parsed data.
 * @param root - the parsed value
 * @param at - the path
 * @returns the value there
 */
export function follow(root: unknown, at: string): unknown {
  let value = root
  const walked: string[] = []
  for (const step of pathSteps(at)) {
    if (Array.isArray(value)) {
      const index = Number(step)
      if (!Number.isInteger(index) || index >= value.length || index < -value.length) {
        throw new Error(`${where(walked)} is an array of ${String(value.length)} items; ${JSON.stringify(step)} is not an index in it.`)
      }
      value = value.at(index)
    } else if (value !== null && typeof value === 'object' && Object.hasOwn(value, step)) {
      value = (value as Record<string, unknown>)[step]
    } else {
      const keys = value !== null && typeof value === 'object' ? Object.keys(value) : []
      const listed = keys.slice(0, 20).map(key => JSON.stringify(key)).join(', ')
      const more = keys.length > 20 ? `, and ${String(keys.length - 20)} more` : ''
      throw new Error(keys.length === 0
        ? `${where(walked)} is ${kindOf(value)}, so it has no ${JSON.stringify(step)}.`
        : `${where(walked)} has no key ${JSON.stringify(step)}. Its keys: ${listed}${more}.`)
    }
    walked.push(step)
  }
  return value
}

const where = (steps: readonly string[]): string => steps.length === 0 ? 'The top level' : `\`${steps.join('.')}\``

/**
 * Formats a count with thousands separators.
 * @param value - the count
 * @returns the text
 */
export const count = (value: number): string => value.toLocaleString('en-US')

/**
 * Formats a byte size.
 * @param bytes - the size
 * @returns the text, such as `2.4 MB`
 */
export function byteSize(bytes: number): string {
  if (bytes < 1000) return `${String(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] as string}`
}

const cut = (text: string, max: number): string => text.length > max ? `${text.slice(0, max)}…` : text

const sampleJson = (value: unknown, max: number): string => {
  return cut(JSON.stringify(value), max)
}

/** The limits one call works with. */
export interface PeekSettings {
  readonly rows: number
  readonly maxLines: number
  readonly maxDepth: number
  readonly maxKeys: number
  readonly exampleChars: number
  readonly sampleChars: number
  readonly maxColumns: number
  readonly maxTables: number
  readonly maxPageReads: number
}

/**
 * The largest array in a value, at most two levels down: where the records most likely are.
 * @param value - the value
 * @returns the array's key path (empty for the value itself) and the array
 */
export function recordsOf(value: unknown): { path: string; items: unknown[] } | undefined {
  if (Array.isArray(value)) return { path: '', items: value }
  let best: { path: string; items: unknown[] } | undefined
  const visit = (node: unknown, path: string, depth: number): void => {
    if (node === null || typeof node !== 'object' || depth > 2) return
    for (const [key, child] of Object.entries(node)) {
      const childPath = path === '' ? key : `${path}.${key}`
      if (Array.isArray(child)) {
        if (best === undefined || child.length > best.items.length) best = { path: childPath, items: child }
      } else visit(child, childPath, depth + 1)
    }
  }
  visit(value, '', 1)
  return best
}

/**
 * Describes parsed JSON or YAML: the shape as a tree, then sample records.
 * @param value - the parsed value (already followed to `at`)
 * @param label - the root's name
 * @param settings - the call's limits
 * @returns the lines
 */
export function describeParsed(value: unknown, label: string, settings: PeekSettings): string[] {
  const shape: Shape = emptyShape()
  addValue(shape, value, settings.maxKeys, settings.maxDepth)
  const { lines, omitted } = shapeLines(shape, label, settings)
  const out = [...lines]
  if (omitted > 0) out.push(`… ${count(omitted)} more lines of structure; pass at to look inside one part.`)
  const kind = kindOf(value)
  if (kind !== 'array' && kind !== 'object') {
    out.push('', `Value: ${sampleJson(value, settings.sampleChars * 4)}`)
    return out
  }
  const records = recordsOf(value)
  if (settings.rows === 0 || records === undefined || records.items.length === 0) return out
  const shown = records.items.slice(0, settings.rows)
  const place = records.path === '' ? '' : ` at \`${records.path}\``
  out.push('', `First ${count(shown.length)} of ${count(records.items.length)} items${place}:`)
  for (const item of shown) out.push(`- ${sampleJson(item, settings.sampleChars)}`)
  return out
}

/**
 * Where a JSON syntax error is, as a line and its text, from the parser's message.
 * @param text - the JSON text
 * @param message - the parser's error message
 * @returns a sentence naming the line, or an empty string when the message gives no position
 */
export function errorLine(text: string, message: string): string {
  const position = /position (\d+)/.exec(message)?.[1]
  if (position === undefined) return ''
  const before = text.slice(0, Number(position))
  const line = before.split('\n').length
  const lineText = text.split('\n')[line - 1] as string
  return ` Line ${String(line)}: ${cut(lineText.trim(), 120)}`
}

const isJson = (line: string): boolean => {
  try {
    JSON.parse(line)
    return true
  } catch {
    return false
  }
}

/** Reads text a stream at a time, as lines. */
async function* lines(chunks: AsyncIterable<string> | Iterable<string>): AsyncGenerator<string> {
  let rest = ''
  for await (const chunk of chunks) {
    const parts = (rest + chunk).split('\n')
    rest = parts.pop() as string
    yield* parts
  }
  if (rest.length > 0) yield rest
}

/**
 * Describes a JSON Lines stream: the merged shape of every line, the line count, and the first lines.
 * @param chunks - the text in chunks
 * @param settings - the call's limits
 * @returns the lines of the description
 */
export async function describeJsonLines(chunks: AsyncIterable<string> | Iterable<string>, settings: PeekSettings): Promise<string[]> {
  const shape = emptyShape()
  const samples: unknown[] = []
  let records = 0
  let bad = 0
  let firstBad: number | undefined
  let lineNumber = 0
  for await (const raw of lines(chunks)) {
    lineNumber += 1
    const line = raw.trim()
    if (line.length === 0) continue
    let value: unknown
    try {
      value = JSON.parse(line) as unknown
    } catch {
      bad += 1
      firstBad ??= lineNumber
      continue
    }
    records += 1
    addValue(shape, value, settings.maxKeys, settings.maxDepth)
    if (samples.length < settings.rows) samples.push(value)
  }
  const { lines: tree, omitted } = shapeLines(shape, 'each line', settings)
  const out = [`${count(records)} records.`, ...tree]
  if (omitted > 0) out.push(`… ${count(omitted)} more lines of structure.`)
  if (bad > 0) out.push(`${count(bad)} lines are not valid JSON; the first is line ${String(firstBad)}.`)
  if (samples.length > 0) {
    out.push('', `First ${count(samples.length)} records:`)
    for (const sample of samples) out.push(`- ${sampleJson(sample, settings.sampleChars)}`)
  }
  return out
}

const cell = (text: string, max: number): string => cut(text.replace(/\s+/g, ' '), max).replaceAll('|', '\\|')

/**
 * Describes delimited text read as a stream: delimiter, header, column types, row count, first rows.
 * @param chunks - the text in chunks
 * @param tab - whether the file is tab-separated by its name
 * @param settings - the call's limits
 * @returns the lines of the description
 */
export async function describeDelimited(chunks: AsyncIterable<string>, tab: boolean, settings: PeekSettings): Promise<string[]> {
  let parser: CsvParser | undefined
  let delimiter = tab ? '\t' : ','
  let header: string[] | undefined
  let named = false as boolean
  let tracker: ColumnTracker | undefined
  const samples: string[][] = []
  let rows = 0
  let ragged = 0
  const take = (row: string[]): void => {
    if (header === undefined) {
      named = looksLikeHeader(row)
      header = named ? row : row.map((_cell, index) => `column ${String(index + 1)}`)
      tracker = new ColumnTracker(header.slice(0, settings.maxColumns), 50)
      if (named) return
    }
    if (row.length === 1 && row[0] === '') return
    rows += 1
    if (row.length !== header.length) ragged += 1
    tracker?.add(row)
    if (samples.length < settings.rows) samples.push(row)
  }
  for await (const chunk of chunks) {
    if (parser === undefined) {
      if (!tab) delimiter = sniffDelimiter(chunk.replace(/^\uFEFF/, ''))
      parser = new CsvParser(delimiter)
      for (const row of parser.push(chunk.replace(/^\uFEFF/, ''))) take(row)
    } else for (const row of parser.push(chunk)) take(row)
  }
  for (const row of parser?.end() ?? []) take(row)
  if (header === undefined || tracker === undefined) return ['The file is empty.']
  const names = ({ ',': 'comma', '\t': 'tab', ';': 'semicolon', '|': 'pipe' } as Record<string, string>)[delimiter] as string
  const out = [
    `${count(rows)} rows, ${count(header.length)} columns, ${names}-separated, ${named ? 'with a header row' : 'no header row'}.`,
    'Columns:',
  ]
  for (const column of tracker.columns) out.push(`- ${column.name}: ${describeColumn(column, rows, settings.exampleChars)}`)
  if (header.length > tracker.columns.length) out.push(`- … ${count(header.length - tracker.columns.length)} more columns.`)
  if (ragged > 0) out.push(`${count(ragged)} rows have a different number of fields than the header.`)
  if (samples.length > 0) {
    const shownColumns = Math.min(header.length, settings.maxColumns)
    out.push('', `First ${count(samples.length)} rows:`, `| ${header.slice(0, shownColumns).map(name => cell(name, settings.exampleChars)).join(' | ')} |`)
    for (const row of samples) {
      const cells = header.slice(0, shownColumns).map((_name, index) => cell(row[index] ?? '', settings.exampleChars))
      out.push(cut(`| ${cells.join(' | ')} |`, settings.sampleChars))
    }
  }
  return out
}

/**
 * Formats a SQLite value for a sample row.
 * @param value - the value
 * @param max - most characters of a text value
 * @returns the text
 */
export function sqliteValue(value: SqliteValue | undefined, max: number): string {
  if (value === undefined) return '(default)'
  if (value === null) return 'NULL'
  if (value instanceof Uint8Array) return `<blob, ${byteSize(value.length)}>`
  if (typeof value === 'string') return JSON.stringify(cut(value, max))
  return String(value)
}

const columnList = (columns: readonly TableColumn[], max: number): string => {
  const listed = columns.slice(0, max).map((column) => {
    const type = column.type.length === 0 ? '' : ` ${column.type.toLowerCase()}`
    return `${column.name}${type}${column.rowid ? ' (rowid)' : ''}`
  })
  return listed.join(', ') + (columns.length > max ? `, and ${String(columns.length - max)} more` : '')
}

/**
 * Describes a SQLite database: its tables with row counts and columns; with `at`, one table in full.
 * @param db - the opened database
 * @param at - a table name, or undefined for the overview
 * @param settings - the call's limits
 * @returns the lines of the description
 */
export async function describeSqlite(db: SqliteFile, at: string | undefined, settings: PeekSettings): Promise<string[]> {
  const schema = await db.schema()
  const tables = schema.filter(entry => entry.type === 'table' && !entry.name.startsWith('sqlite_'))
  const indexes = schema.filter(entry => entry.type === 'index')
  const others = schema.filter(entry => entry.type === 'view' || entry.type === 'trigger')
  const countText = async (entry: SchemaEntry): Promise<string> => {
    const counted = await db.count(entry.rootPage)
    return counted.complete ? `${count(counted.rows)} rows` : `at least ${count(counted.rows)} rows (counting stopped at the page-read limit)`
  }
  const out: string[] = []
  if (at !== undefined) {
    const table = tables.find(entry => entry.name === at) ?? tables.find(entry => entry.name.toLowerCase() === at.toLowerCase())
    if (table === undefined) {
      throw new Error(`No table named ${JSON.stringify(at)}. Tables: ${tables.map(entry => entry.name).join(', ') || 'none'}.`)
    }
    out.push(`Table ${table.name}: ${await countText(table)}.`, table.sql.replace(/\s+/g, ' ').trim())
    const own = indexes.filter(entry => entry.table === table.name && entry.sql.length > 0)
    for (const index of own) out.push(index.sql.replace(/\s+/g, ' ').trim())
    out.push(...await sampleRows(db, table, settings))
    return out
  }
  out.push(`${count(tables.length)} tables, ${count(indexes.length)} indexes${others.length === 0 ? '' : `, ${others.map(entry => `${entry.type} ${entry.name}`).join(', ')}`}.`)
  for (const table of tables.slice(0, settings.maxTables)) {
    out.push(`- ${table.name}: ${await countText(table)}; ${columnList(tableColumns(table.sql), settings.maxColumns)}`)
  }
  if (tables.length > settings.maxTables) out.push(`- … ${count(tables.length - settings.maxTables)} more tables.`)
  const only = tables.length === 1 ? tables[0] : undefined
  if (only !== undefined) out.push(...await sampleRows(db, only, settings))
  else if (tables.length > 1) out.push('', 'Pass at with a table name to see its full definition and first rows.')
  return out
}

async function sampleRows(db: SqliteFile, table: SchemaEntry, settings: PeekSettings): Promise<string[]> {
  let rows: Awaited<ReturnType<SqliteFile['firstRows']>>
  try {
    rows = await db.firstRows(table.rootPage, settings.rows)
  } catch (error) {
    if (error instanceof PageLimitError) return ['', 'First rows not read: the page-read limit was reached.']
    throw error
  }
  if (rows.length === 0) return []
  const columns = tableColumns(table.sql)
  const out = ['', `First ${count(rows.length)} rows:`]
  for (const { record, rowid } of rows) {
    const width = Math.max(columns.length, record.length)
    const fields = Array.from({ length: width }, (_unused, index) => {
      const column = columns[index]
      const value = column?.rowid === true && record[index] === null && rowid !== undefined ? rowid : record[index]
      return `${column?.name ?? `column ${String(index + 1)}`}: ${sqliteValue(value, settings.exampleChars)}`
    })
    out.push(cut(`- ${fields.join(', ')}`, settings.sampleChars))
  }
  return out
}

/** The lists `at` names in a WebAssembly module. */
export const WASM_LISTS = ['imports', 'exports', 'sections'] as const

const sectionLabel = (module: WasmModule, id: number, name: string): string => {
  if (id === 0) return `custom ${JSON.stringify(name)}`
  const entries = module.counts.get(id)
  return entries === undefined ? name : `${name} (${count(entries)})`
}

/**
 * Describes a WebAssembly binary: its sections, imports, defined memories and tables, exports, and
 * start function; with `at`, one of those lists in full.
 * @param module - what the binary declares
 * @param at - `imports`, `exports`, `sections`, or undefined for the overview
 * @param settings - the call's limits; `maxKeys` bounds each list in the overview, `maxLines` a full list
 * @param maxParseBytes - the section byte limit, named when a section was not read
 * @returns the lines of the description
 */
export function describeWasm(module: WasmModule, at: string | undefined, settings: PeekSettings, maxParseBytes: number): string[] {
  const list = at?.trim().toLowerCase()
  if (list !== undefined && !(WASM_LISTS as readonly string[]).includes(list)) {
    throw new Error(`at must name a list in a WebAssembly ${module.layer}: ${WASM_LISTS.join(', ')}.`)
  }
  const imports = module.imports.map(entry => `- ${entry.module}.${entry.name}: ${entry.kind === 'func' ? 'func ' : entry.kind === 'global' || entry.kind === 'tag' ? `${entry.kind} ` : ''}${entry.detail}`)
  const exports = module.exports.map(entry => `- ${entry.name}: ${entry.detail}`)
  const sections = module.sections.map(section => `- ${sectionLabel(module, section.id, section.name)}: offset 0x${section.offset.toString(16)}, ${byteSize(section.size)}`)
  const bounded = (lines: readonly string[], max: number, name: string): string[] => lines.length <= max
    ? [...lines]
    : [...lines.slice(0, max), `- … ${count(lines.length - max)} more; pass at: "${name}" to list them.`]
  if (list !== undefined) {
    const chosen = list === 'imports' ? imports : list === 'exports' ? exports : sections
    if (chosen.length === 0) return [`No ${list}.`]
    const shown = chosen.slice(0, settings.maxLines)
    return [`${count(chosen.length)} ${list}:`, ...shown, ...chosen.length > shown.length ? [`- … ${count(chosen.length - shown.length)} more not shown.`] : []]
  }
  const labels = module.sections.map(section => sectionLabel(module, section.id, section.name))
  const shownLabels = labels.slice(0, settings.maxKeys).join(', ') + (labels.length > settings.maxKeys ? `, and ${count(labels.length - settings.maxKeys)} more` : '')
  if (module.layer === 'component') {
    return [`WebAssembly component (version ${String(module.version)}), ${count(labels.length)} sections: ${shownLabels}.`, 'Only the section list of a component is read.']
  }
  const out = [`Version ${String(module.version)}, ${count(labels.length)} sections: ${shownLabels}.`]
  if (module.imports.length > 0) out.push(`Imports (${count(module.imports.length)}):`, ...bounded(imports, settings.maxKeys, 'imports'))
  for (const line of module.defined) out.push(`Defines ${line}.`)
  if (module.exports.length > 0) out.push(`Exports (${count(module.exports.length)}):`, ...bounded(exports, settings.maxKeys, 'exports'))
  if (module.start !== undefined) out.push(`Start function: ${String(module.start)}.`)
  if (module.skipped.length > 0) out.push(`Not read, above the ${byteSize(maxParseBytes)} section limit: ${module.skipped.join(', ')}.`)
  return out
}

/** The binary-file limits of one call. */
export interface BinarySettings {
  readonly hexBytes: number
  readonly stringScanBytes: number
  readonly maxStrings: number
  readonly minStringLength: number
  readonly exampleChars: number
}

/**
 * Describes a binary file: what its first bytes identify it as, executable header facts, entropy and
 * printable strings of its first bytes, and a hex dump; with `at`, only a hex dump from that offset.
 * @param read - reads bytes of the file
 * @param size - the file size
 * @param head - the file's first bytes
 * @param at - a byte offset, or undefined for the overview
 * @param settings - the call's limits
 * @returns the lines of the description
 */
export async function describeBinary(
  read: (offset: number, length: number) => Promise<Uint8Array>,
  size: number,
  head: Uint8Array,
  at: string | undefined,
  settings: BinarySettings,
): Promise<string[]> {
  if (at !== undefined) {
    const offset = byteOffset(at, size)
    const bytes = await read(offset, Math.min(settings.hexBytes, size - offset))
    return [`${count(bytes.length)} bytes from offset 0x${offset.toString(16)}:`, ...hexDump(bytes, offset)]
  }
  const kind = identify(head)
  const out = [kind === undefined ? 'Not identified by its first bytes.' : `Identified as ${kind.name}.`]
  const facts = await executableFacts(head, read)
  if (facts !== undefined) out.push(facts)
  if (kind?.hint !== undefined) out.push(`For this kind, ${kind.hint}.`)
  const scanned = await read(0, Math.min(size, settings.stringScanBytes))
  const stats = byteStats(scanned, settings.minStringLength, settings.maxStrings)
  const range = scanned.length === size ? 'the whole file' : `the first ${byteSize(scanned.length)}`
  out.push(`Entropy over ${range}: ${stats.entropy.toFixed(2)} bits per byte${stats.entropy > 7.5 ? ', as compressed or encrypted data have' : ''}.`)
  if (stats.total > 0) {
    const listed = stats.strings.length === 0 ? '' : `; the first ${count(stats.strings.length)}:`
    out.push(`Printable strings of ${String(settings.minStringLength)}+ characters in ${range}: ${count(stats.total)}${listed}`)
    for (const text of stats.strings) out.push(`- ${JSON.stringify(cut(text, settings.exampleChars))}`)
  }
  const dump = scanned.subarray(0, settings.hexBytes)
  out.push(`First ${count(dump.length)} bytes:`, ...hexDump(dump, 0))
  if (size > dump.length) out.push('Pass at with a byte offset, such as 0x1000, to dump another part.')
  return out
}

/**
 * Reads and describes one file.
 * @param fs - the file system
 * @param target - the resolved file
 * @param display - the path shown in the result
 * @param args - the call's arguments
 * @param settings - the call's limits
 * @param config - the plugin settings
 * @param signal - aborts the reads
 * @returns the result value
 */
export async function peek(
  fs: FileSystem,
  target: FsTarget,
  display: string,
  args: DataPeekArgs,
  settings: PeekSettings,
  config: Required<Config>,
  signal?: AbortSignal,
): Promise<DataPeekValue> {
  const info = await fs.stat(target, signal)
  if (info === undefined) throw new Error(`${display} does not exist.`)
  if (info.type !== 'file') throw new Error(`${display} is a ${info.type}, not a file.`)
  const size = info.size ?? 0
  const head = size === 0 ? new Uint8Array() : await fs.readByteRange(target, { offset: 0, length: Math.min(size, 512) }, signal)
  const format = detectFormat(display, head)
  if (format === undefined) {
    throw new Error(`${display} is not a format data_peek reads (JSON, JSON Lines, YAML, CSV, TSV, SQLite, WebAssembly, or a binary file). Use read for other text files.`)
  }
  const formatName = ({ tsv: 'TSV', jsonl: 'JSON Lines', wasm: 'WebAssembly', binary: 'binary' } as Partial<Record<DataFormat, string>>)[format] ?? format.toUpperCase()
  const title = `${display}: ${formatName}, ${byteSize(size)}`
  const read = async (offset: number, length: number): Promise<Uint8Array> => await fs.readByteRange(target, { offset, length }, signal)
  if (format === 'wasm') {
    let module: WasmModule
    try {
      module = await readWasm(read, size, config.maxParseBytes, settings.maxPageReads, byteSize)
    } catch (error) {
      // The reader throws RangeError for a length or offset that runs past a section or the file.
      if (error instanceof RangeError) throw new Error(`${display} looks truncated or damaged: ${error.message}.`)
      throw error
    }
    return { format, text: [title, ...describeWasm(module, args.at, settings, config.maxParseBytes)].join('\n') }
  }
  if (format === 'binary') {
    return { format, text: [title, ...await describeBinary(read, size, head, args.at, { ...config, exampleChars: settings.exampleChars })].join('\n') }
  }
  if (args.at !== undefined && (format === 'jsonl' || format === 'csv' || format === 'tsv')) {
    throw new Error('at works for JSON and YAML (a key path) and for SQLite (a table name), not for JSON Lines or delimited text.')
  }
  if (format === 'sqlite') {
    const db = await SqliteFile.open(read, settings.maxPageReads)
    let wal: Awaited<ReturnType<FileSystem['stat']>>
    try {
      wal = await fs.stat(await fs.resolve(`${fs.processPath(target)}-wal`, signal === undefined ? {} : { signal }), signal)
    } catch {
      // A -wal file that cannot be found or read is treated as absent.
      wal = undefined
    }
    const note = wal?.type === 'file' && (wal.size ?? 0) > 0 ? ['Changes still in the -wal file are not included.'] : []
    let described: string[]
    try {
      described = await describeSqlite(db as SqliteFile, args.at, settings)
    } catch (error) {
      // Offsets that point outside a page or the file mean the file is truncated or damaged.
      if (error instanceof RangeError) throw new Error(`${display} looks truncated or damaged: ${error.message}.`)
      throw error
    }
    return { format, text: [title, ...described, ...note].join('\n') }
  }
  if (format === 'jsonl') {
    return { format, text: [title, ...await describeJsonLines(await fs.streamText(target, signal), settings)].join('\n') }
  }
  if (format === 'csv' || format === 'tsv') {
    return { format: 'csv', text: [title, ...await describeDelimited(await fs.streamText(target, signal), format === 'tsv', settings)].join('\n') }
  }
  if (size > config.maxParseBytes) {
    throw new Error(`${display} is ${byteSize(size)}, above the ${byteSize(config.maxParseBytes)} limit for parsing a whole ${format.toUpperCase()} file.`)
  }
  const text = (await fs.readText(target, signal)).replace(/^\uFEFF/, '')
  let value: unknown
  let documents = 1
  if (format === 'yaml') {
    const list = [...parseAllDocuments(text)]
    const failed = list.find(document => document.errors.length > 0)
    if (failed !== undefined) throw new Error(`${display} is not valid YAML: ${(failed.errors[0] as Error).message}`)
    const values = list.map(document => document.toJS() as unknown)
    documents = values.length
    value = values.length === 1 ? values[0] : values
  } else {
    try {
      value = JSON.parse(text) as unknown
    } catch (error) {
      const message = (error as Error).message
      // A .json file of one value per line is JSON Lines.
      const nonEmpty = text.split('\n').filter(line => line.trim().length > 0)
      if (nonEmpty.length > 1 && nonEmpty.every(isJson)) {
        return { format: 'jsonl', text: [`${display}: JSON Lines, ${byteSize(size)}`, ...await describeJsonLines([text], settings)].join('\n') }
      }
      throw new Error(`${display} is not valid JSON: ${message}.${errorLine(text, message)}`)
    }
  }
  const label = args.at === undefined ? 'top level' : args.at
  const followed = args.at === undefined ? value : follow(value, args.at)
  const multi = documents === 1 ? '' : `, ${count(documents)} documents`
  return { format, text: [title + multi, ...describeParsed(followed, label, settings)].join('\n') }
}

/**
 * Registers the `data_peek` tool and its system prompt section.
 * @param ctx - the plugin context
 * @param config - the plugin settings
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = config as Required<Config>

  ctx.systemPrompt.section({
    name: 'tool:data_peek',
    order: ctx.systemPrompt.getSectionOrder('TOOL_DATA_PEEK'),
    text: SECTION,
  })

  ctx.tools.register(defineTool({
    name: 'data_peek',
    description: 'The structure of a JSON, JSON Lines, YAML, CSV/TSV, or SQLite file (keys and types, row counts, a few sample rows) without reading it whole. For a WebAssembly module it lists the sections, imports, and exports with their signatures; for another binary file it names the format and shows executable header facts, printable strings, and a hex dump.',
    parameters: {
      path: { type: 'string', required: true, description: 'The data file.' },
      at: { type: 'string', description: 'A key path inside JSON or YAML (items[0].meta), a table name in SQLite, imports, exports, or sections in WebAssembly, or a byte offset (4096 or 0x1000) in another binary file.' },
      rows: { type: 'integer', description: 'Sample rows to show (0 for none).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          format: { type: 'string', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    presentCall: (args: unknown) => {
      const { path, at } = args as DataPeekArgs
      return { card: 'generic', title: `data_peek: ${path}${at === undefined ? '' : ` at ${at}`}`, kind: 'read' }
    },
    async execute(args: DataPeekArgs, exec) {
      validateDataPeekArgs(args, settings.maxRows)
      const fs = ctx.fs
      const where = await sessionWorkspacePath(ctx.get('workspaceBranchViews'), exec.agent?.session)
      const root = await ctx.fs.resolve(where, { signal: exec.signal })
      const base = fs.processPath(root)
      const target = await fs.resolve(args.path, { cwd: base, signal: exec.signal })
      return await peek(fs, target, args.path, args, { ...settings, rows: args.rows ?? settings.sampleRows }, settings, exec.signal)
    },
  }))
}
