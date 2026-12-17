import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as DataPeek from '../src/index.ts'
import {
  addValue, byteSize, cellType, ColumnTracker, CsvParser, decodeRecord, describeColumn, describeShape, detectFormat, emptyShape,
  errorLine, follow, kindOf, looksLikeHeader, mergeShape, pathSteps, readVarint, recordsOf, shapeLines, sniffDelimiter, splitLine,
  sqliteValue, SqliteFile, tableColumns, validateDataPeekArgs,
} from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-data-peek-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) await writeFile(join(root, path), content)
  return root
}

async function setup(root: string, config: DataPeek.Config = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(DataPeek, config)
  return ctx
}

let counter = 0
async function peek(ctx: Context, args: unknown, who?: unknown): Promise<ToolExecutionResult & { text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`peek-${String(++counter)}`), name: 'data_peek', arguments: args, signal: new AbortController().signal,
    ...who === undefined ? {} : { agent: who as never },
  })
  return { ...result, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

const SETTINGS = {
  rows: 2, maxLines: 50, maxDepth: 8, maxKeys: 5, exampleChars: 20, sampleChars: 200, maxColumns: 3, maxTables: 2, maxPageReads: 1000,
}

async function* chunked(...parts: string[]): AsyncGenerator<string> {
  yield* parts
}

describe('shape', () => {
  it('names kinds', () => {
    expect([null, undefined, [], {}, new Date(0), true, 1, 1.5, 2n, 'x'].map(kindOf))
      .toEqual(['null', 'null', 'array', 'object', 'string', 'boolean', 'integer', 'number', 'integer', 'string'])
  })

  it('merges objects, arrays, optional keys, and examples', () => {
    const shape = emptyShape()
    addValue(shape, { id: 1, tags: ['a', 'b'], meta: { on: true } }, 10, 8)
    addValue(shape, { id: 2, tags: [], when: new Date(0) }, 10, 8)
    const { lines, omitted } = shapeLines(shape, 'root', { exampleChars: 5, maxLines: 10 })
    expect(omitted).toBe(0)
    expect(lines).toEqual([
      'root: object',
      '  id: integer, e.g. 1',
      '  tags: array[0–2] of string, e.g. "a"',
      '  meta?: object, in 50%',
      '    on: boolean, e.g. true',
      '  when?: string, e.g. "1970-…", in 50%',
    ])
  })

  it('turns an object with too many keys into a map and lists array items', () => {
    const shape = emptyShape()
    addValue(shape, { a: { n: 1 }, b: { n: 2 } }, 2, 8)
    addValue(shape, { c: { n: 3 }, d: { n: 4, x: 'y' } }, 2, 8)
    addValue(shape, { e: { n: 5 } }, 2, 8)
    expect(shapeLines(shape, 'ids', { exampleChars: 10, maxLines: 3 })).toEqual({
      lines: ['ids: object with up to 4 keys', '  <each value>: object', '    n: integer, e.g. 1'],
      omitted: 1,
    })
    const rows = emptyShape()
    addValue(rows, [{ a: 1 }, { a: 2, b: null }, [1]], 10, 8)
    expect(shapeLines(rows, 'rows', { exampleChars: 10, maxLines: 10 }).lines)
      .toEqual(['rows: array[3] of object | array[1] of integer, e.g. 1', '  a: integer, e.g. 1', '  b?: null, in 50%'])
  })

  it('stops at the depth limit and merges shapes', () => {
    const shallow = emptyShape()
    addValue(shallow, { deep: { deeper: 1 } }, 10, 1)
    expect(shapeLines(shallow, 'x', { exampleChars: 10, maxLines: 10 }).lines).toEqual(['x: object', '  deep: object'])
    const into = emptyShape()
    const from = emptyShape()
    addValue(from, { k: [1], m: { a: 1, b: 2, c: 3 } }, 2, 8)
    mergeShape(into, from)
    mergeShape(into, from)
    expect(into.seen).toBe(2)
    expect(into.keys?.get('k')?.seen).toBe(2)
    expect(describeShape(into.keys?.get('m') as DataPeek.Shape, { exampleChars: 10 })).toBe('object with up to 3 keys')
    const scalar = emptyShape()
    addValue(scalar, 'long text here', 10, 8)
    addValue(scalar, null, 10, 8)
    expect(describeShape(scalar, { exampleChars: 4 })).toBe('string | null, e.g. "long…"')
    const emptyArray = emptyShape()
    addValue(emptyArray, [], 10, 0)
    expect(describeShape(emptyArray, { exampleChars: 4 })).toBe('array')
  })
})

describe('csv', () => {
  it('parses quotes, escaped quotes, line breaks, and CRLF across chunks', () => {
    const parser = new CsvParser(',')
    const rows = [
      ...parser.push('a,"b,c",d\r'),
      ...parser.push('\n"x ""y"" z","multi\nline",\r\n'),
      ...parser.push('q"r,"",s'),
      ...parser.end(),
    ]
    expect(rows).toEqual([['a', 'b,c', 'd'], ['x "y" z', 'multi\nline', ''], ['q"r', '', 's']])
    expect(parser.end()).toEqual([])
    const cr = new CsvParser(';')
    expect([...cr.push('a;b\rc;d\n'), ...cr.end()]).toEqual([['a', 'b'], ['c', 'd']])
    expect(splitLine('', ',')).toEqual([''])
  })

  it('sniffs the delimiter', () => {
    expect(sniffDelimiter('a\tb\tc\n1\t2\t3\n')).toBe('\t')
    expect(sniffDelimiter('a;b\n1;2\n')).toBe(';')
    expect(sniffDelimiter('one column\nvalue\n')).toBe(',')
    expect(sniffDelimiter('a|b|c\n1|2|3\n4|5|6')).toBe('|')
    expect(sniffDelimiter('a,b;c\n')).toBe(',')
  })

  it('types cells, spots headers, and describes columns', () => {
    expect(['', '12', '-3.5e2', '.5', 'TRUE', '2026-12-17', '2026-12-17T10:00:00Z', 'x'].map(cellType))
      .toEqual(['empty', 'integer', 'number', 'number', 'boolean', 'date', 'date', 'text'])
    expect(looksLikeHeader(['id', 'name'])).toBe(true)
    expect(looksLikeHeader(['1', 'name'])).toBe(false)
    expect(looksLikeHeader([])).toBe(false)
    const tracker = new ColumnTracker(['n', 'kind', 'note', 'blank'], 3)
    const notes = ['first note that is long', 'b', 'c', 'd', 'e']
    notes.forEach((note, index) =>{  tracker.add([String(index + 1), index % 2 === 0 ? 'a' : 'b', note, '']) })
    tracker.add(['x', 'a'])
    type Stats = DataPeek.ColumnStats
    const [n, kind, note, blank] = tracker.columns as [Stats, Stats, Stats, Stats]
    expect(describeColumn(n, 6, 10)).toBe('integer 83%, text 17%; 1 to 5; e.g. "1"')
    expect(describeColumn(kind, 6, 10)).toBe('text; values: "a", "b"')
    expect(describeColumn(note, 6, 10)).toBe('text; 1 empty; e.g. "first note…"')
    expect(describeColumn(blank, 6, 10)).toBe('empty')
  })
})

describe('sqlite records', () => {
  it('reads varints and records', () => {
    expect(readVarint(Uint8Array.from([0x81, 0x00]), 0)).toEqual({ value: 128n, length: 2 })
    expect(readVarint(Uint8Array.from(Array.from({ length: 9 }, () => 0xff)), 0).length).toBe(9)
    // Header: size 8, then types 1, 7, 9, 10, 14 (blob of 1), 15 (text of 1), 6.
    const float = new Uint8Array(8)
    new DataView(float.buffer).setFloat64(0, 1.5)
    const big = Uint8Array.from([0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
    const payload = Uint8Array.from([8, 1, 7, 9, 10, 14, 15, 6, 0xff, ...float, 0xab, 0x41, ...big])
    expect(decodeRecord(payload, 1)).toEqual([-1, 1.5, 1, null, Uint8Array.from([0xab]), 'A', 9_223_372_036_854_775_807n])
    expect(decodeRecord(Uint8Array.from([2, 15, 0x41]), 1)).toEqual(['A'])
    // Truncated input reads as zeros rather than failing.
    expect(readVarint(Uint8Array.from([0x80]), 0)).toEqual({ value: 0n, length: 2 })
    expect(readVarint(Uint8Array.from(Array.from({ length: 8 }, () => 0xff)), 0).length).toBe(9)
    expect(decodeRecord(Uint8Array.from([2, 1]), 1)).toEqual([0])
    expect(decodeRecord(Uint8Array.from([2, 17, 0x41, 0]), 2)).toEqual(['A'])
    expect(decodeRecord(Uint8Array.from([2, 17, 0, 0x41]), 3)).toEqual(['A'])
  })

  it('reads columns from CREATE TABLE', () => {
    expect(tableColumns('CREATE TABLE t ("my col" TEXT NOT NULL, [b] VARCHAR(10) DEFAULT \'x,y\', `c`, id INTEGER PRIMARY KEY, '
      + 'd integer primary key desc, CONSTRAINT k UNIQUE (b), PRIMARY KEY (b), CHECK (c > 0))')).toEqual([
      { name: 'my col', type: 'TEXT', rowid: false },
      { name: 'b', type: 'VARCHAR(10)', rowid: false },
      { name: 'c', type: '', rowid: false },
      { name: 'id', type: 'INTEGER', rowid: true },
      { name: 'd', type: 'integer', rowid: false },
    ])
    expect(tableColumns('CREATE VIRTUAL TABLE t USING fts5')).toEqual([])
    expect(tableColumns('CREATE TABLE t ()')).toEqual([])
  })

  it('opens only SQLite files', async () => {
    expect(await SqliteFile.open(async () => new Uint8Array(10), 10)).toBeUndefined()
    expect(await SqliteFile.open(async () => new Uint8Array(100), 10)).toBeUndefined()
  })

  it('formats values', () => {
    expect([undefined, null, new Uint8Array(2000), 'abcdef', 3n, 2.5].map(value => sqliteValue(value, 3)))
      .toEqual(['(default)', 'NULL', '<blob, 2.0 KB>', '"abc…"', '3', '2.5'])
  })
})

describe('helpers', () => {
  it('detects formats', () => {
    const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
    expect(detectFormat('a.db', bytes('SQLite format 3\u0000rest'))).toBe('sqlite')
    expect(detectFormat('a.db', bytes('{"x":1}'))).toBe('json')
    expect(detectFormat('data.NDJSON', bytes('{}'))).toBe('jsonl')
    expect(detectFormat('data', bytes('\uFEFF  [1]'))).toBe('json')
    expect(detectFormat('notes.txt', bytes('hello'))).toBeUndefined()
  })

  it('validates arguments', () => {
    expect(() =>{  validateDataPeekArgs({ path: ' ' }, 5) }).toThrow('path must name a file')
    expect(() =>{  validateDataPeekArgs({ path: 'a', at: '' }, 5) }).toThrow('at must be')
    expect(() =>{  validateDataPeekArgs({ path: 'a', rows: 6 }, 5) }).toThrow('rows must be a whole number from 0 to 5')
    expect(() =>{  validateDataPeekArgs({ path: 'a', at: 'x', rows: 0 }, 5) }).not.toThrow()
  })

  it('follows key paths', () => {
    const data = { items: [{ meta: { 'a.b': 1 } }, { meta: 2 }], n: 3 }
    expect(pathSteps('items[0].meta')).toEqual(['items', '0', 'meta'])
    expect(pathSteps('/items/0/"meta"')).toEqual(['items', '0', 'meta'])
    expect(follow(data, 'items[-1].meta')).toBe(2)
    expect(() => follow(data, 'items.9')).toThrow('`items` is an array of 2 items; "9" is not an index in it.')
    expect(() => follow(data, 'nope')).toThrow('The top level has no key "nope". Its keys: "items", "n".')
    expect(() => follow(data, 'n.x')).toThrow('`n` is integer, so it has no "x".')
    const wide = Object.fromEntries(Array.from({ length: 25 }, (_unused, index) => [`k${String(index)}`, index]))
    expect(() => follow(wide, 'z')).toThrow(', and 5 more.')
  })

  it('finds records and formats sizes and errors', () => {
    expect(recordsOf([1])).toEqual({ path: '', items: [1] })
    expect(recordsOf({ a: { b: [1, 2], c: [1] }, d: [1], e: { f: { g: { h: [1, 2, 3] } } } })).toEqual({ path: 'a.b', items: [1, 2] })
    expect(recordsOf({ a: 1 })).toBeUndefined()
    expect([999, 1500, 25_000_000, 3e15].map(byteSize)).toEqual(['999 B', '1.5 KB', '25 MB', '3000 TB'])
    expect(errorLine('{\n  "a": 1,\n}', 'Expected double-quoted property name in JSON at position 12')).toBe(' Line 3: }')
    expect(errorLine('x', 'Unexpected end of JSON input')).toBe('')
  })

  it('describes parsed values and streams', async () => {
    expect(DataPeek.describeParsed('just text', 'top level', SETTINGS)).toEqual(['top level: string, e.g. "just text"', '', 'Value: "just text"'])
    expect(DataPeek.describeParsed({ a: [] }, 'top level', SETTINGS)).toEqual(['top level: object', '  a: array[0]'])
    expect(DataPeek.describeParsed({ a: 1 }, 'top level', { ...SETTINGS, maxLines: 1 })).toEqual([
      'top level: object', '… 1 more lines of structure; pass at to look inside one part.',
    ])
    const lines = await DataPeek.describeJsonLines(chunked('{"a":1}\n\n{"a":', '2, "b": 3}\nnot json\n{"a":3}'), { ...SETTINGS, maxLines: 2 })
    expect(lines).toEqual([
      '3 records.', 'each line: object', '  a: integer, e.g. 1', '… 1 more lines of structure.', '1 lines are not valid JSON; the first is line 4.',
      '', 'First 2 records:', '- {"a":1}', '- {"a":2,"b":3}',
    ])
    expect(await DataPeek.describeJsonLines(chunked(''), SETTINGS)).toEqual(['0 records.', 'each line: '])
    expect(await DataPeek.describeDelimited(chunked(''), false, SETTINGS)).toEqual(['The file is empty.'])
    expect(await DataPeek.describeDelimited(chunked(), false, SETTINGS)).toEqual(['The file is empty.'])
    expect(await DataPeek.describeDelimited(chunked('name\nAna\n\nB', 'o\n'), false, { ...SETTINGS, rows: 0 })).toEqual([
      '2 rows, 1 columns, comma-separated, with a header row.', 'Columns:', '- name: text; e.g. "Ana"',
    ])
  })
})

describe('data_peek tool', () => {
  it('registers its section and presents calls', async () => {
    const ctx = await setup(await project({}))
    const section = (await ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:data_peek')
    expect(section?.text).toContain('call data_peek on it instead of read')
    const registered: { presentCall?: (args: unknown) => unknown }[] = []
    const tools = { register: (tool: never) => registered.push(tool) }
    DataPeek.apply({ systemPrompt: { section: () => undefined, getSectionOrder: () => 0 }, tools } as never)
    expect(registered[0]?.presentCall?.({ path: 'a.json' })).toEqual({ card: 'generic', title: 'data_peek: a.json', kind: 'read' })
    expect(registered[0]?.presentCall?.({ path: 'a.db', at: 'users' })).toEqual({ card: 'generic', title: 'data_peek: a.db at users', kind: 'read' })
  })

  it('describes JSON, follows at, and reports syntax errors', async () => {
    const items = Array.from({ length: 4 }, (_unused, index) => ({ id: index, name: `item ${String(index)}`, ...index % 2 === 0 ? { extra: true } : {} }))
    const ctx = await setup(await project({
      'data.json': JSON.stringify({ version: '1.0', items }),
      'broken.json': '{\n  "a": 1,\n}',
      'lines.json': '{"a":1}\n{"a":2}\n',
      'events.jsonl': '{"a":1}\n',
    }), { sampleRows: 2 })
    const result = await peek(ctx, { path: 'data.json' })
    expect(result.text).toBe([
      'data.json: JSON, 154 B',
      'top level: object',
      '  version: string, e.g. "1.0"',
      '  items: array[4] of object',
      '    id: integer, e.g. 0',
      '    name: string, e.g. "item 0"',
      '    extra?: boolean, e.g. true, in 50%',
      '',
      'First 2 of 4 items at `items`:',
      '- {"id":0,"name":"item 0","extra":true}',
      '- {"id":1,"name":"item 1"}',
    ].join('\n').replace('154 B', result.text.split('\n')[0]?.split(', ')[1] as string))
    expect((await peek(ctx, { path: 'data.json', at: 'items[1]', rows: 0 })).text).toContain('items[1]: object')
    expect((await peek(ctx, { path: 'broken.json' })).text).toContain('is not valid JSON')
    expect((await peek(ctx, { path: 'lines.json' })).text).toContain('lines.json: JSON Lines')
    expect((await peek(ctx, { path: 'events.jsonl' })).text).toMatch(/^events\.jsonl: JSON Lines, 8 B\n1 records\./)
    const small = await setup(await project({ 'big.json': '[1, 2, 3]' }), { maxParseBytes: 8 })
    expect((await peek(small, { path: 'big.json' })).text).toContain('big.json is 9 B, above the 8 B limit')
  })

  it('describes YAML, multi-document YAML, and YAML errors', async () => {
    const ctx = await setup(await project({
      'one.yaml': 'name: app\nports:\n  - 80\n  - 443\n',
      'many.yml': 'kind: A\n---\nkind: B\n',
      'bad.yaml': 'a: [1, 2\n',
    }))
    expect((await peek(ctx, { path: 'one.yaml' })).text).toContain('ports: array[2] of integer, e.g. 80')
    expect((await peek(ctx, { path: 'many.yml' })).text).toMatch(/^many\.yml: YAML, \d+ B, 2 documents\n/)
    expect((await peek(ctx, { path: 'bad.yaml' })).text).toContain('is not valid YAML')
  })

  it('describes CSV and TSV and refuses at for them', async () => {
    const csv = ['id,name,score', '1,Ana,9.5', '2,"Lee, Jr.",7', '3,Bo', ''].join('\n')
    const ctx = await setup(await project({ 'people.csv': `\uFEFF${csv}`, 'plain.tsv': '1\t2\n3\t4', 'wide.csv': 'a,b,c,d,e\n1,2,3,4,5\n' }), { maxColumns: 4 })
    const text = (await peek(ctx, { path: 'people.csv' })).text
    expect(text).toContain('3 rows, 3 columns, comma-separated, with a header row.')
    expect(text).toContain('- score: number 50%, integer 50%; 1 empty; 7 to 9.5; e.g. "9.5"')
    expect(text).toContain('1 rows have a different number of fields than the header.')
    expect(text).toContain('| 2 | Lee, Jr. | 7 |')
    const tsv = (await peek(ctx, { path: 'plain.tsv' })).text
    expect(tsv).toContain('2 rows, 2 columns, tab-separated, no header row.')
    expect(tsv).toContain('| column 1 | column 2 |')
    expect((await peek(ctx, { path: 'wide.csv', rows: 1 })).text).toContain('- … 1 more columns.')
    expect((await peek(ctx, { path: 'people.csv', at: 'name' })).text).toContain('at works for JSON and YAML')
  })

  it('refuses missing files, folders, and unknown formats', async () => {
    const root = await project({ 'notes.txt': 'hello', 'empty.json': '' })
    const ctx = await setup(root)
    expect((await peek(ctx, { path: 'missing.json' })).text).toContain('missing.json does not exist.')
    expect((await peek(ctx, { path: '.' })).text).toContain('is a directory, not a file.')
    expect((await peek(ctx, { path: 'notes.txt' })).text).toContain('is not a format data_peek reads')
    expect((await peek(ctx, { path: 'empty.json' })).text).toContain('is not valid JSON')
    expect((await peek(ctx, { path: 'notes.txt' }, { session: { id: 's', header: { cwd: root } } })).text).toContain('not a format')
    expect((await peek(ctx, { path: 'notes.txt' }, { session: { id: 's', header: { cwd: '' } } })).text).toContain('not a format')
  })
})

describe('data_peek on SQLite', () => {
  async function database(file: string, build: (db: DatabaseSync) => void): Promise<void> {
    const db = new DatabaseSync(file)
    db.exec('PRAGMA page_size = 512')
    build(db)
    db.close()
  }

  it('lists tables, counts rows across pages, and shows one table in full', async () => {
    const root = await project({})
    await database(join(root, 'app.db'), (db) => {
      db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, bio TEXT, avatar BLOB, score REAL)')
      db.exec('CREATE INDEX users_name ON users (name)')
      db.exec('CREATE TABLE tags (tag TEXT PRIMARY KEY, uses INTEGER) WITHOUT ROWID')
      db.exec('CREATE TABLE empty (x, email TEXT UNIQUE)')
      db.exec('CREATE VIEW names AS SELECT name FROM users')
      // One transaction: row-by-row commits take seconds on a slow Windows runner.
      db.exec('BEGIN')
      const insert = db.prepare('INSERT INTO users (name, bio, avatar, score) VALUES (?, ?, ?, ?)')
      insert.run('first', 'x'.repeat(3000), new Uint8Array(4), 1.5)
      for (let index = 1; index < 300; index += 1) insert.run(`user ${String(index)}`, null, null, index)
      const tag = db.prepare('INSERT INTO tags VALUES (?, ?)')
      for (let index = 0; index < 400; index += 1) tag.run(`tag-${String(index).padStart(4, '0')}${'x'.repeat(30)}`, index)
      db.exec('COMMIT')
      db.exec('ALTER TABLE users ADD COLUMN late TEXT DEFAULT \'d\'')
    })
    await writeFile(join(root, 'app.db-wal'), 'pending')
    const ctx = await setup(root, { maxColumns: 3, maxTables: 2 })
    const overview = (await peek(ctx, { path: 'app.db' })).text
    expect(overview).toContain('3 tables, 2 indexes, view names.')
    expect(overview).toContain('- users: 300 rows; id integer (rowid), name text, bio text, and 3 more')
    expect(overview).toContain('- tags: 400 rows; tag text, uses integer')
    expect(overview).toContain('- … 1 more tables.')
    expect(overview).toContain('Pass at with a table name')
    expect(overview).toContain('Changes still in the -wal file are not included.')
    const users = (await peek(ctx, { path: 'app.db', at: 'USERS', rows: 2 })).text
    expect(users).toContain('Table users: 300 rows.')
    expect(users).toContain('CREATE INDEX users_name ON users (name)')
    expect(users).toContain('- id: 1, name: "first", bio: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…", avatar: <blob, 4 B>, score: 1.5, late: (default)')
    expect((await peek(ctx, { path: 'app.db', at: 'tags', rows: 1 })).text).toContain('- tag: "tag-0000xxx')
    expect((await peek(ctx, { path: 'app.db', at: 'empty' })).text).toBe('app.db: SQLITE, 9.2 KB\nTable empty: 0 rows.\nCREATE TABLE empty (x, email TEXT UNIQUE)\nChanges still in the -wal file are not included.'
      .replace('9.2 KB', overview.split('\n')[0]?.split(', ')[1] as string))
    expect((await peek(ctx, { path: 'app.db', at: 'nope' })).text).toContain('No table named "nope". Tables: users, tags, empty.')
    expect((await peek(ctx, { path: 'app.db', at: 'users', rows: 20 })).text).toContain('- id: 20, name: "user 19"')
    expect((await peek(ctx, { path: 'app.db', at: 'tags', rows: 20 })).text).toMatch(/- tag: "tag-0019x+", uses: 19/)
    expect((await peek(ctx, { path: 'app.db', at: 'users', rows: 0 })).text).not.toContain('First')
  })

  it('reads UTF-16 databases, a lone table, and stops at the page-read limit', async () => {
    const root = await project({})
    for (const [file, encoding] of [['le.sqlite', 'UTF-16le'], ['be.sqlite', 'UTF-16be']] as const) {
      await database(join(root, file), (db) => {
        db.exec(`PRAGMA encoding = '${encoding}'`)
        db.exec('CREATE TABLE notes (body)')
        db.prepare('INSERT INTO notes VALUES (?)').run('héllo')
      })
    }
    await database(join(root, 'none.db'), (db) =>{  db.exec('CREATE TABLE gone (a); DROP TABLE gone') })
    await database(join(root, 'big.db'), (db) => {
      db.exec('CREATE TABLE rows (n INTEGER, pad TEXT)')
      const insert = db.prepare('INSERT INTO rows VALUES (?, ?)')
      // The first row spills onto overflow pages, which counting never reads.
      db.exec('BEGIN')
      for (let index = 0; index < 3000; index += 1) insert.run(index, 'p'.repeat(index === 0 ? 3000 : 40))
      db.exec('COMMIT')
    })
    await database(join(root, 'odd.db'), (db) => { db.exec('CREATE TABLE t (a, b); INSERT INTO t VALUES (1, 2)') })
    // A schema that names fewer columns than the rows hold. Edited in the file's bytes, at the same
    // length, because newer SQLite builds refuse writable_schema.
    const odd = await readFile(join(root, 'odd.db'))
    const declared = odd.indexOf('CREATE TABLE t (a, b)')
    expect(declared).toBeGreaterThan(0)
    odd.write('CREATE TABLE t (a)   ', declared, 'latin1')
    await writeFile(join(root, 'odd.db'), odd)
    const all = await setup(root)
    expect((await peek(all, { path: 'big.db' })).text).toContain('- rows: 3,000 rows; n integer, pad text')
    expect((await peek(all, { path: 'odd.db' })).text).toContain('- a: 1, column 2: 2')
    expect((await peek(all, { path: 'none.db', at: 'x' })).text).toContain('No table named "x". Tables: none.')
    const ctx = await setup(root, { maxPageReads: 10 })
    expect((await peek(ctx, { path: 'le.sqlite' })).text).toContain('- notes: 1 rows; body\n')
    expect((await peek(ctx, { path: 'le.sqlite' })).text).toContain('- body: "héllo"')
    expect((await peek(ctx, { path: 'be.sqlite' })).text).toContain('- body: "héllo"')
    expect((await peek(ctx, { path: 'none.db' })).text).toContain('0 tables, 0 indexes.')
    const big = (await peek(ctx, { path: 'big.db' })).text
    expect(big).toContain('counting stopped at the page-read limit')
    expect(big).toContain('First rows not read: the page-read limit was reached.')
  })

  it('reports a database cut short and reads through a bare file system', async () => {
    const root = await project({})
    await database(join(root, 'long.db'), (db) => {
      db.exec('CREATE TABLE t (body TEXT)')
      db.prepare('INSERT INTO t VALUES (?)').run('z'.repeat(5000))
    })
    const bytes = await readFile(join(root, 'long.db'))
    // Keep the schema page and the table's root page; drop the overflow pages after them.
    await writeFile(join(root, 'cut.db'), bytes.subarray(0, 1024))
    const ctx = await setup(root)
    expect((await peek(ctx, { path: 'cut.db', at: 't' })).text).toContain('cut.db looks truncated or damaged: page 3 is past the end of the file.')
    const settings = { ...SETTINGS, rows: 1 }
    const config = DataPeek.Config({}) as Required<DataPeek.Config>
    const fake = (walSize: number | undefined, walFails: boolean) => ({
      stat: async (target: string) => target.endsWith('-wal') ? (walFails ? undefined : { type: 'file', size: walSize }) : { type: 'file' },
      readByteRange: async (_target: unknown, range: { offset: number; length: number }) =>
        bytes.subarray(range.offset, range.offset + range.length),
      processPath: (target: string) => target,
      resolve: async (path: string) => {
        if (walFails) throw new Error('no such file')
        return path
      },
      readText: async () => '{}',
    }) as never
    expect((await DataPeek.peek(fake(undefined, false), 'x.json' as never, 'x.json', { path: 'x.json' }, settings, config)).text)
      .toBe('x.json: JSON, 0 B\ntop level: object')
    const sized = { ...fake(undefined, false) as object, stat: async (target: string) => target.endsWith('-wal') ? { type: 'file' } : { type: 'file', size: bytes.length } }
    expect((await DataPeek.peek(sized as never, 'l.db' as never, 'l.db', { path: 'l.db' }, settings, config)).text).not.toContain('-wal')
    const failing = { ...fake(undefined, true) as object, stat: async () => ({ type: 'file', size: bytes.length }) }
    expect((await DataPeek.peek(failing as never, 'l.db' as never, 'l.db', { path: 'l.db' }, settings, config)).text).toContain('- body: "zzz')
  })

  it('reports a corrupt database', async () => {
    const header = new Uint8Array(512)
    header.set(new TextEncoder().encode('SQLite format 3\u0000'))
    new DataView(header.buffer).setUint16(16, 1)
    const ctx = await setup(await project({ 'broken.db': header }), { maxPageReads: 10 })
    expect((await peek(ctx, { path: 'broken.db' })).text).toContain('broken.db looks truncated or damaged: page 1 is past the end of the file.')
  })
})
