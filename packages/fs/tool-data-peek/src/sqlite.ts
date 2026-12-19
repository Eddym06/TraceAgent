/**
 * A small read-only reader for SQLite database files: the schema, each table's row count, and the
 * first rows, read page by page from the file so a big database is never loaded whole. It follows
 * the file format directly, so it works on any file system backend without a SQLite library.
 * @module @eddym06/traceagent-tool-data-peek/sqlite
 */

/** Reads bytes of the database file. */
export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>

/** The 16 bytes every SQLite database file starts with. */
export const SQLITE_MAGIC = 'SQLite format 3\u0000'

/** A row of `sqlite_schema` (the table, index, view, and trigger list). */
export interface SchemaEntry {
  readonly type: string
  readonly name: string
  readonly table: string
  readonly rootPage: number
  readonly sql: string
}

/** A value read from a record. */
export type SqliteValue = null | number | bigint | string | Uint8Array

/** A counted b-tree: entries found, and whether counting stopped at the page limit. */
export interface RowCount {
  readonly rows: number
  readonly complete: boolean
}

/**
 * Reads a varint (1 to 9 bytes, big-endian, 7 bits per byte, the ninth byte whole).
 * @param bytes - the buffer
 * @param offset - where it starts
 * @returns the value and the bytes it took
 */
export function readVarint(bytes: Uint8Array, offset: number): { value: bigint; length: number } {
  let value = 0n
  for (let index = 0; index < 8; index += 1) {
    const byte = bytes[offset + index] ?? 0
    value = (value << 7n) | BigInt(byte & 0x7f)
    if ((byte & 0x80) === 0) return { value, length: index + 1 }
  }
  value = (value << 8n) | BigInt(bytes[offset + 8] ?? 0)
  return { value, length: 9 }
}

const readInt = (bytes: Uint8Array, offset: number, size: number): bigint => {
  let value = 0n
  for (let index = 0; index < size; index += 1) value = (value << 8n) | BigInt(bytes[offset + index] ?? 0)
  const bits = BigInt(size * 8)
  return value >= 1n << (bits - 1n) ? value - (1n << bits) : value
}

const smallInt = (value: bigint): number | bigint =>
  value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value

/**
 * Decodes a record (a row's payload): a header of serial types, then the values.
 * @param payload - the whole payload
 * @param encoding - the database text encoding: 1 UTF-8, 2 UTF-16LE, 3 UTF-16BE
 * @returns the values in column order
 */
export function decodeRecord(payload: Uint8Array, encoding: number): SqliteValue[] {
  const header = readVarint(payload, 0)
  const headerEnd = Number(header.value)
  const types: number[] = []
  for (let offset = header.length; offset < headerEnd;) {
    const type = readVarint(payload, offset)
    types.push(Number(type.value))
    offset += type.length
  }
  const decoder = new TextDecoder(encoding === 2 ? 'utf-16le' : encoding === 3 ? 'utf-16be' : 'utf-8')
  const values: SqliteValue[] = []
  let offset = headerEnd
  for (const type of types) {
    if (type === 0) values.push(null)
    else if (type >= 1 && type <= 6) {
      const size = [0, 1, 2, 3, 4, 6, 8][type] as number
      values.push(smallInt(readInt(payload, offset, size)))
      offset += size
    } else if (type === 7) {
      values.push(new DataView(payload.buffer, payload.byteOffset + offset, 8).getFloat64(0))
      offset += 8
    } else if (type === 8 || type === 9) values.push(type - 8)
    else if (type >= 12) {
      const size = Math.floor((type - 12) / 2)
      const bytes = payload.subarray(offset, offset + size)
      values.push(type % 2 === 0 ? bytes : decoder.decode(bytes))
      offset += size
    } else {
      // Types 10 and 11 are reserved; nothing in a valid file uses them.
      values.push(null)
    }
  }
  return values
}

/** A database opened for reading. */
export class SqliteFile {
  /** Page size in bytes. */
  readonly pageSize: number
  /** Usable bytes of a page (the page size less the reserved tail). */
  readonly usable: number
  /** Text encoding: 1 UTF-8, 2 UTF-16LE, 3 UTF-16BE. */
  readonly encoding: number
  /** Pages in the file according to the header. */
  readonly pageCount: number
  private readonly pages = new Map<number, Uint8Array>()
  private reads = 0

  /**
   * @param read - reads bytes of the file
   * @param header - the first 100 bytes
   * @param maxReads - most page reads, so a huge database cannot keep the call going
   */
  constructor(private readonly read: ReadRange, header: Uint8Array, private readonly maxReads: number) {
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
    const size = view.getUint16(16)
    this.pageSize = size === 1 ? 65_536 : size
    this.usable = this.pageSize - (header[20] as number)
    this.encoding = view.getUint32(56) || 1
    this.pageCount = view.getUint32(28)
  }

  /**
   * Opens a database file.
   * @param read - reads bytes of the file
   * @param maxReads - most page reads per database
   * @returns the database, or undefined when the file is not a SQLite database
   */
  static async open(read: ReadRange, maxReads: number): Promise<SqliteFile | undefined> {
    const header = await read(0, 100)
    if (header.length < 100 || new TextDecoder().decode(header.subarray(0, 16)) !== SQLITE_MAGIC) return undefined
    return new SqliteFile(read, header, maxReads)
  }

  /** Whether the page-read limit was reached. */
  get exhausted(): boolean {
    return this.reads >= this.maxReads
  }

  private async page(number: number): Promise<Uint8Array> {
    const cached = this.pages.get(number)
    if (cached !== undefined) return cached
    if (this.exhausted) throw new PageLimitError()
    this.reads += 1
    const bytes = await this.read((number - 1) * this.pageSize, this.pageSize)
    if (bytes.length < this.pageSize) throw new RangeError(`page ${String(number)} is past the end of the file`)
    if (this.pages.size < 256) this.pages.set(number, bytes)
    return bytes
  }

  /**
   * Reads a cell's payload, following its overflow pages.
   * @param page - the page bytes
   * @param offset - where the payload size varint starts (after an interior index cell's child pointer)
   * @param index - whether the cell is in an index b-tree (which keeps less of the payload on the page)
   * @param withRowid - whether a rowid varint follows the size (table leaf cells)
   */
  private async payload(
    page: Uint8Array, offset: number, index: boolean, withRowid: boolean,
  ): Promise<{ payload: Uint8Array; rowid?: bigint | undefined }> {
    const size = readVarint(page, offset)
    let cursor = offset + size.length
    let rowid: bigint | undefined
    if (withRowid) {
      const key = readVarint(page, cursor)
      rowid = key.value
      cursor += key.length
    }
    const total = Number(size.value)
    const maxLocal = index ? Math.floor((this.usable - 12) * 64 / 255) - 23 : this.usable - 35
    const minLocal = Math.floor((this.usable - 12) * 32 / 255) - 23
    if (total <= maxLocal) return { payload: page.subarray(cursor, cursor + total), rowid }
    const k = minLocal + ((total - minLocal) % (this.usable - 4))
    const local = k <= maxLocal ? k : minLocal
    const out = new Uint8Array(total)
    out.set(page.subarray(cursor, cursor + local))
    let written = local
    let next = new DataView(page.buffer, page.byteOffset + cursor + local, 4).getUint32(0)
    while (next !== 0 && written < total) {
      const overflow = await this.page(next)
      const chunk = overflow.subarray(4, 4 + Math.min(this.usable - 4, total - written))
      out.set(chunk, written)
      written += chunk.length
      next = new DataView(overflow.buffer, overflow.byteOffset, 4).getUint32(0)
    }
    return { payload: out, rowid }
  }

  private headerAt(number: number): number {
    return number === 1 ? 100 : 0
  }

  /**
   * Visits a b-tree's entries in key order, stopping when the visitor returns false.
   * @param root - the root page
   * @param visit - called with each entry's record and, in a table, its rowid
   * @returns false when the visit stopped early
   */
  async walk(root: number, visit: (record: SqliteValue[], rowid?: bigint) => boolean): Promise<boolean> {
    const page = await this.page(root)
    const start = this.headerAt(root)
    const type = page[start] as number
    const cells = new DataView(page.buffer, page.byteOffset + start + 3, 2).getUint16(0)
    const leaf = type === 0x0d || type === 0x0a
    const index = type === 0x0a || type === 0x02
    const pointers = start + (leaf ? 8 : 12)
    for (let cell = 0; cell < cells; cell += 1) {
      const offset = new DataView(page.buffer, page.byteOffset + pointers + cell * 2, 2).getUint16(0)
      if (!leaf && !await this.walk(new DataView(page.buffer, page.byteOffset + offset, 4).getUint32(0), visit)) return false
      if (type === 0x05) continue
      const { payload, rowid } = await this.payload(page, leaf ? offset : offset + 4, index, type === 0x0d)
      if (!visit(decodeRecord(payload, this.encoding), rowid)) return false
    }
    if (!leaf) return await this.walk(new DataView(page.buffer, page.byteOffset + start + 8, 4).getUint32(0), visit)
    return true
  }

  /**
   * Counts a b-tree's entries from its page headers, without decoding the rows.
   * @param root - the root page
   * @returns the count, and whether it is complete
   */
  async count(root: number): Promise<RowCount> {
    let rows = 0
    let complete = true
    const visit = async (number: number): Promise<void> => {
      if (this.exhausted && !this.pages.has(number)) {
        complete = false
        return
      }
      const page = await this.page(number)
      const start = this.headerAt(number)
      const type = page[start] as number
      const cells = new DataView(page.buffer, page.byteOffset + start + 3, 2).getUint16(0)
      // An index's interior cells hold entries too; a table's interior cells only route.
      if (type === 0x0d || type === 0x0a || type === 0x02) rows += cells
      if (type !== 0x05 && type !== 0x02) return
      for (let cell = 0; cell < cells; cell += 1) {
        const offset = new DataView(page.buffer, page.byteOffset + start + 12 + cell * 2, 2).getUint16(0)
        await visit(new DataView(page.buffer, page.byteOffset + offset, 4).getUint32(0))
      }
      await visit(new DataView(page.buffer, page.byteOffset + start + 8, 4).getUint32(0))
    }
    await visit(root)
    return { rows, complete }
  }

  /**
   * Reads `sqlite_schema`.
   * @returns every table, index, view, and trigger
   */
  async schema(): Promise<SchemaEntry[]> {
    const entries: SchemaEntry[] = []
    await this.walk(1, (record) => {
      const [type, name, table, rootPage, sql] = record
      entries.push({
        type: String(type),
        name: String(name),
        table: String(table),
        rootPage: Number(rootPage),
        sql: typeof sql === 'string' ? sql : '',
      })
      return true
    })
    return entries
  }

  /**
   * Reads a table's first rows.
   * @param root - the table's root page
   * @param limit - most rows
   * @returns the rows with their rowids (undefined in a WITHOUT ROWID table)
   */
  async firstRows(root: number, limit: number): Promise<{ record: SqliteValue[]; rowid?: bigint | undefined }[]> {
    const rows: { record: SqliteValue[]; rowid?: bigint | undefined }[] = []
    if (limit <= 0) return rows
    await this.walk(root, (record, rowid) => {
      rows.push({ record, rowid })
      return rows.length < limit
    })
    return rows
  }
}

/** Thrown when a database needs more page reads than allowed. */
export class PageLimitError extends Error {
  constructor() {
    super('The page-read limit for this database was reached.')
  }
}

/** A column of a table, from its CREATE TABLE statement. */
export interface TableColumn {
  readonly name: string
  readonly type: string
  /** Whether it is the INTEGER PRIMARY KEY, stored as the rowid. */
  readonly rowid: boolean
}

const unquote = (name: string): string => name.replace(/^["`[]|["`\]]$/g, '')

const splitTopLevel = (text: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let quote: string | undefined
  let current = ''
  for (const char of text) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined
    } else if (char === '\'' || char === '"' || char === '`') quote = char
    else if (char === '[') quote = ']'
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim().length > 0) parts.push(current.trim())
  return parts
}

/** A column definition's type name: the words (and size in parentheses) before the first constraint keyword. */
const COLUMN_TYPE = new RegExp(
  '^([a-z_][\\w\\s]*?(?:\\([^)]*\\))?)(?=\\s+(?:constraint|primary|not|null|unique|check|default|collate|references|generated|as)\\b|\\s*$)',
  'i',
)

/**
 * The columns a CREATE TABLE statement declares, in order.
 * @param sql - the statement
 * @returns the columns; empty when the statement cannot be read (CREATE TABLE ... AS SELECT)
 */
export function tableColumns(sql: string): TableColumn[] {
  const open = sql.indexOf('(')
  const close = sql.lastIndexOf(')')
  if (open < 0 || close <= open) return []
  const definitions = splitTopLevel(sql.slice(open + 1, close))
  const columns: TableColumn[] = []
  for (const definition of definitions) {
    if (/^(?:constraint|primary\s+key|unique|check|foreign\s+key)\b/i.test(definition)) continue
    const match = /^("[^"]*"|`[^`]*`|\[[^\]]*\]|\S+)\s*(.*)$/s.exec(definition) as RegExpExecArray
    const rest = match[2] as string
    const type = COLUMN_TYPE.exec(rest)?.[1]?.trim() ?? ''
    columns.push({
      name: unquote(match[1] as string),
      type,
      rowid: /^integer$/i.test(type) && /\bprimary\s+key\b/i.test(rest) && !/\bdesc\b/i.test(rest),
    })
  }
  return columns
}
