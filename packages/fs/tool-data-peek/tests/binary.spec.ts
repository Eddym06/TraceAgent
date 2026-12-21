import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as DataPeek from '../src/index.ts'
import {
  byteOffset, byteSize, byteStats, describeWasm, detectFormat, executableFacts, functionTypes, hexDump, identify, isWasm, limits,
  looksBinary, memoryText, readImports, readWasm, valueType, WasmCursor,
} from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function project(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-data-peek-bin-'))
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
async function peek(ctx: Context, args: unknown): Promise<{ isError: boolean; text: string }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId(`bin-${String(++counter)}`), name: 'data_peek', arguments: args, signal: new AbortController().signal,
  })
  return { isError: result.isError, text: result.content.map(block => (block.type === 'text' ? block.text : '')).join('') }
}

// --- WebAssembly assembly helpers -------------------------------------------------------------

const uleb = (value: number): number[] => {
  const out: number[] = []
  let rest = value
  do {
    let byte = rest & 0x7f
    rest = Math.floor(rest / 128)
    if (rest !== 0) byte |= 0x80
    out.push(byte)
  } while (rest !== 0)
  return out
}
const text = (value: string): number[] => {
  const bytes = [...new TextEncoder().encode(value)]
  return [...uleb(bytes.length), ...bytes]
}
const vec = (...entries: number[][]): number[] => [...uleb(entries.length), ...entries.flat()]
const section = (id: number, payload: number[]): number[] => [id, ...uleb(payload.length), ...payload]
const module = (...sections: number[][]): Uint8Array<ArrayBuffer> =>
  new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sections.flat()])

const I32 = 0x7f
const I64 = 0x7e
const FUNCREF = 0x70

/** A valid module: imports a function and a memory, defines and exports `add`, has a start function and a name section. */
const SAMPLE = module(
  section(1, vec([0x60, ...vec([I32], [I32]), ...vec([I32])], [0x60, ...vec([I32]), ...vec()], [0x60, ...vec(), ...vec()])),
  section(2, vec(
    [...text('env'), ...text('log'), 0x00, ...uleb(1)],
    [...text('env'), ...text('memory'), 0x02, 0x00, ...uleb(1)],
  )),
  section(3, vec(uleb(0), uleb(2))),
  section(4, vec([FUNCREF, 0x01, ...uleb(1), ...uleb(10)])),
  section(6, vec([I32, 0x00, 0x41, 0x00, 0x0b])),
  section(7, vec(
    [...text('add'), 0x00, ...uleb(1)],
    [...text('memory'), 0x02, ...uleb(0)],
    [...text('init'), 0x00, ...uleb(2)],
    [...text('g'), 0x03, ...uleb(0)],
  )),
  section(8, uleb(2)),
  section(10, vec(
    [...uleb(7), 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b],
    [...uleb(2), 0x00, 0x0b],
  )),
  section(0, [...text('name'), 0x00]),
)

const SETTINGS = {
  rows: 2, maxLines: 50, maxDepth: 8, maxKeys: 5, exampleChars: 20, sampleChars: 200, maxColumns: 3, maxTables: 2, maxPageReads: 1000,
}

const reader = (bytes: Uint8Array) => async (offset: number, length: number): Promise<Uint8Array> => bytes.subarray(offset, offset + length)

describe('WebAssembly reader', () => {
  it('builds a module the runtime accepts', () => {
    expect(WebAssembly.validate(SAMPLE)).toBe(true)
    expect(isWasm(SAMPLE)).toBe(true)
    expect(isWasm(new Uint8Array([0x00, 0x61]))).toBe(false)
  })

  it('reads cursors, value types, limits, and signatures', () => {
    expect(() => new WasmCursor(new Uint8Array()).byte()).toThrow('the section ends early')
    expect(() => new WasmCursor(new Uint8Array(Array.from({ length: 11 }, () => 0x80))).u()).toThrow('longer than 10 bytes')
    expect(new WasmCursor(new Uint8Array([0xe5, 0x8e, 0x26])).u()).toBe(624_485)
    expect(() => new WasmCursor(new Uint8Array([5, 0x61])).name()).toThrow('runs past the section')
    const types = new WasmCursor(new Uint8Array([0x7b, 0x6f, 0x63, 0x70, 0x64, 0x80, 0x01, 0x40]))
    expect([valueType(types), valueType(types), valueType(types), valueType(types), valueType(types)]).toEqual(['v128', 'externref', 'ref null', 'ref', 'type 0x40'])
    expect(limits(new WasmCursor(new Uint8Array([0x03, 1, 4])))).toEqual({ min: 1, max: 4, shared: true })
    expect(limits(new WasmCursor(new Uint8Array([0x00, 2])))).toEqual({ min: 2, shared: false })
    expect(memoryText({ min: 1, max: 2, shared: true }, byteSize)).toBe('1 page (66 KB), max 2 pages (131 KB), shared')
    expect(memoryText({ min: 0, shared: false }, byteSize)).toBe('0 pages (0 B), no maximum')
    expect(functionTypes(new WasmCursor(new Uint8Array([2, 0x60, 0, 2, I32, I64, 0x5f, 0])))).toEqual(['() -> (i32, i64)'])
  })

  it('reads every import kind and refuses an unknown one', () => {
    const imports = new WasmCursor(new Uint8Array(vec(
      [...text('m'), ...text('t'), 0x01, FUNCREF, 0x00, ...uleb(3)],
      [...text('m'), ...text('g'), 0x03, I32, 0x01],
      [...text('m'), ...text('c'), 0x03, I64, 0x00],
      [...text('m'), ...text('e'), 0x04, 0x00, ...uleb(9)],
      [...text('m'), ...text('f'), 0x00, ...uleb(0)],
    )))
    expect(readImports(imports, ['(i32) -> ()'], byteSize)).toEqual({
      imports: [
        { module: 'm', name: 't', kind: 'table', detail: 'funcref, 3 entries' },
        { module: 'm', name: 'g', kind: 'global', detail: 'mutable i32' },
        { module: 'm', name: 'c', kind: 'global', detail: 'i64' },
        { module: 'm', name: 'e', kind: 'tag', detail: 'type 9' },
        { module: 'm', name: 'f', kind: 'func', detail: '(i32) -> ()' },
      ],
      functions: [0],
    })
    expect(() => readImports(new WasmCursor(new Uint8Array(vec([...text('m'), ...text('x'), 0x09]))), [], byteSize)).toThrow('unknown kind 0x9')
  })

  it('reads a module, a component, and refuses damaged binaries', async () => {
    const sample = await readWasm(reader(SAMPLE), SAMPLE.length, 1000, 100, byteSize)
    expect(sample.layer).toBe('module')
    expect(sample.start).toBe(2)
    expect(sample.defined).toEqual(['table 0: funcref, 1 entries, max 10'])
    expect(sample.exports.map(entry => entry.detail)).toEqual(['func (i32, i32) -> i32', 'memory 0', 'func () -> ()', 'global 0'])

    const component = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00, ...section(0, [...text('c'), 1]), ...section(42, [])])
    const read = await readWasm(reader(component), component.length, 1000, 100, byteSize)
    expect(read.layer).toBe('component')
    expect(read.sections.map(entry => entry.name)).toEqual(['custom', 'unknown 42'])

    await expect(readWasm(reader(SAMPLE), 4, 1000, 100, byteSize)).rejects.toThrow('shorter than the 8-byte header')
    const long = module(section(1, [0x00, 0x00]))
    await expect(readWasm(reader(long), long.length - 1, 1000, 100, byteSize)).rejects.toThrow('section 1 runs past the end of the file')
    const many = module(...Array.from({ length: 3 }, () => section(0, text('x'))))
    await expect(readWasm(reader(many), many.length, 1000, 2, byteSize)).rejects.toThrow('more than 2 sections')
    const badExport = module(section(7, vec([...text('x'), 0x07, 0])))
    await expect(readWasm(reader(badExport), badExport.length, 1000, 100, byteSize)).rejects.toThrow('export x has an unknown kind 0x7')

    const bare = module(section(5, vec([0x00, 1])), section(7, vec([...text('f'), 0x00, ...uleb(4)])), section(99, []))
    const facts = await readWasm(reader(bare), bare.length, 1000, 100, byteSize)
    expect(facts.defined).toEqual(['memory 0: 1 page (66 KB), no maximum'])
    expect(facts.exports).toEqual([{ name: 'f', kind: 'func', index: 4, detail: 'func 4' }])
    expect(facts.start).toBeUndefined()
    expect([...facts.counts.keys()]).toEqual([5, 7])

    const typed = module(section(1, vec([0x60, ...vec(), ...vec()])), section(3, vec(uleb(5))), section(7, vec([...text('f'), 0x00, ...uleb(0)])))
    expect((await readWasm(reader(typed), typed.length, 1000, 100, byteSize)).exports[0]?.detail).toBe('func type 5')
  })

  it('describes the overview, the full lists, and what it did not read', async () => {
    const sample = await readWasm(reader(SAMPLE), SAMPLE.length, 1000, 100, byteSize)
    expect(describeWasm(sample, undefined, SETTINGS, 1000)).toEqual([
      'Version 1, 9 sections: type (3), import (2), function (2), table (1), global (1), and 4 more.',
      'Imports (2):',
      '- env.log: func (i32) -> ()',
      '- env.memory: 1 page (66 KB), no maximum',
      'Defines table 0: funcref, 1 entries, max 10.',
      'Exports (4):',
      '- add: func (i32, i32) -> i32',
      '- memory: memory 0',
      '- init: func () -> ()',
      '- g: global 0',
      'Start function: 2.',
    ])
    expect(describeWasm(sample, ' Sections ', { ...SETTINGS, maxLines: 3 }, 1000)).toEqual([
      '9 sections:',
      '- type (3): offset 0xa, 14 B',
      '- import (2): offset 0x1a, 25 B',
      '- function (2): offset 0x35, 3 B',
      '- … 6 more not shown.',
    ])
    expect(describeWasm(sample, 'imports', SETTINGS, 1000)[0]).toBe('2 imports:')
    expect(describeWasm(sample, 'exports', { ...SETTINGS, maxKeys: 1 }, 1000)).toHaveLength(5)
    expect(describeWasm(sample, undefined, { ...SETTINGS, maxKeys: 1 }, 1000)).toContain('- … 3 more; pass at: "exports" to list them.')
    expect(() => describeWasm(sample, 'code', SETTINGS, 1000)).toThrow('at must name a list in a WebAssembly module: imports, exports, sections.')

    const tagged = module(section(2, vec([...text('m'), ...text('e'), 0x04, 0x00, 0x00], [...text('m'), ...text('g'), 0x03, I32, 0x00])))
    const tags = await readWasm(reader(tagged), tagged.length, 1000, 100, byteSize)
    expect(describeWasm(tags, undefined, SETTINGS, 1000)).toEqual(['Version 1, 1 sections: import (2).', 'Imports (2):', '- m.e: tag type 0', '- m.g: global i32'])
    expect(describeWasm(tags, 'exports', SETTINGS, 1000)).toEqual(['No exports.'])

    const skipped = await readWasm(reader(SAMPLE), SAMPLE.length, 4, 100, byteSize)
    expect(describeWasm(skipped, undefined, SETTINGS, 4).at(-1)).toBe('Not read, above the 4 B section limit: type, import, table, export.')

    const component = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00, ...section(1, [])])
    expect(describeWasm(await readWasm(reader(component), component.length, 1000, 100, byteSize), undefined, SETTINGS, 1000))
      .toEqual(['WebAssembly component (version 13), 1 sections: type.', 'Only the section list of a component is read.'])
  })
})

// --- Other binary files -----------------------------------------------------------------------

const ELF = (bits: 1 | 2, data: 1 | 2): Uint8Array => {
  const head = new Uint8Array(64)
  head.set([0x7f, 0x45, 0x4c, 0x46, bits, data, 1])
  const view = new DataView(head.buffer)
  view.setUint16(16, 3, data === 1)
  view.setUint16(18, bits === 2 ? 0x3e : 0x99, data === 1)
  return head
}

const PE = (optional: number, characteristics: number, subsystem: number): Uint8Array => {
  const bytes = new Uint8Array(0x80 + 24 + 70)
  bytes.set([0x4d, 0x5a])
  const view = new DataView(bytes.buffer)
  view.setUint32(0x3c, 0x80, true)
  bytes.set([0x50, 0x45, 0, 0], 0x80)
  view.setUint16(0x80 + 4, 0xaa64, true)
  view.setUint16(0x80 + 22, characteristics, true)
  view.setUint16(0x80 + 24, optional, true)
  view.setUint16(0x80 + 24 + 68, subsystem, true)
  return bytes
}

const MACHO = (first: number): Uint8Array => {
  const head = new Uint8Array(32)
  head.set([first, 0xfa, 0xed, 0xfe])
  const view = new DataView(head.buffer)
  view.setUint32(4, 0x0100000c, true)
  view.setUint32(12, 6, true)
  return head
}

describe('binary reader', () => {
  it('detects WebAssembly and binary files and leaves plain text alone', () => {
    expect(detectFormat('x.bin', SAMPLE)).toBe('wasm')
    expect(detectFormat('x', new Uint8Array([1, 2, 0, 3]))).toBe('binary')
    expect(detectFormat('doc', new TextEncoder().encode('%PDF-1.7\n'))).toBe('binary')
    expect(detectFormat('notes.txt', new TextEncoder().encode('plain\ttext\r\n'))).toBeUndefined()
    expect(looksBinary(new Uint8Array())).toBe(false)
    expect(looksBinary(new Uint8Array([1, 2, 3, 0x41]))).toBe(true)
    expect(looksBinary(new TextEncoder().encode(`${'a'.repeat(20)}\u0001`))).toBe(false)
    const tar = new Uint8Array(300)
    tar.set(new TextEncoder().encode('ustar'), 257)
    expect(identify(tar)?.name).toBe('tar archive')
    expect(identify(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toEqual({ name: 'PNG image', hint: 'read_image shows it' })
    expect(identify(new Uint8Array([9, 9, 9]))).toBeUndefined()
  })

  it('reads ELF, PE, and Mach-O headers', async () => {
    const none = async (): Promise<Uint8Array> => new Uint8Array()
    expect(await executableFacts(ELF(2, 1), none)).toBe('ELF 64-bit little-endian, shared object or PIE executable, x86-64.')
    expect(await executableFacts(ELF(1, 2), none)).toBe('ELF 32-bit big-endian, shared object or PIE executable, 0x99.')
    const pe = PE(0x20b, 0x2000, 3)
    expect(await executableFacts(pe.subarray(0, 64), reader(pe))).toBe('PE32+ DLL, ARM64, Windows console.')
    const exe = PE(0x10b, 0, 7)
    expect(await executableFacts(exe.subarray(0, 64), reader(exe))).toBe('PE32 executable, ARM64, 0x7.')
    expect(await executableFacts(exe.subarray(0, 64), reader(exe.subarray(0, 0x84)))).toBe('DOS executable with no PE header.')
    const short = exe.slice(0, 0x80 + 30)
    expect(await executableFacts(short.subarray(0, 64), reader(short))).toBe('DOS executable with no PE header.')
    expect(await executableFacts(MACHO(0xcf), none)).toBe('Mach-O 64-bit, dynamic library, ARM64.')
    expect(await executableFacts(MACHO(0xce), none)).toBe('Mach-O 32-bit, dynamic library, ARM64.')
    for (const head of [ELF(2, 1).subarray(0, 8), PE(0x10b, 0, 2).subarray(0, 8), MACHO(0xcf).subarray(0, 8), new Uint8Array([1, 2, 3])]) {
      expect(await executableFacts(head, none)).toBeUndefined()
    }
  })

  it('collects strings, measures entropy, dumps bytes, and reads offsets', () => {
    const bytes = new TextEncoder().encode('ab\u0000hello world\u0000tiny\u0000another string')
    expect(byteStats(bytes, 6, 1)).toEqual({ strings: ['hello world'], total: 2, entropy: expect.any(Number) as number })
    expect(byteStats(new Uint8Array(8), 2, 5).entropy).toBe(0)
    expect(hexDump(new TextEncoder().encode('0123456789abcdefXY'), 0x10)).toEqual([
      '00000010  30 31 32 33 34 35 36 37 38 39 61 62 63 64 65 66  0123456789abcdef',
      '00000020  58 59                                            XY',
    ])
    expect(hexDump(new Uint8Array([0, 0x7f]), 0)).toEqual(['00000000  00 7f                                            ..'])
    expect(byteOffset('0x1F', 100)).toBe(31)
    expect(byteOffset(' 40 ', 100)).toBe(40)
    expect(() => byteOffset('end', 100)).toThrow('at must be a byte offset')
    expect(() => byteOffset('100', 100)).toThrow('offset 100 is past the end of the file (100 bytes).')
  })
})

describe('data_peek on binary files', () => {
  it('describes a WebAssembly module and refuses a damaged one', async () => {
    const root = await project({ 'add.wasm': SAMPLE, 'cut.wasm': SAMPLE.subarray(0, 20) })
    const ctx = await setup(root)
    const overview = await peek(ctx, { path: 'add.wasm' })
    expect(overview.text.split('\n').slice(0, 3)).toEqual([
      `add.wasm: WebAssembly, ${byteSize(SAMPLE.length)}`,
      'Version 1, 9 sections: type (3), import (2), function (2), table (1), global (1), export (4), start, code (2), custom "name".',
      'Imports (2):',
    ])
    expect((await peek(ctx, { path: 'add.wasm', at: 'exports' })).text).toContain('- add: func (i32, i32) -> i32')
    expect((await peek(ctx, { path: 'cut.wasm' })).text).toContain('cut.wasm looks truncated or damaged: section 1 runs past the end of the file.')
  })

  it('passes on read failures that are not damage', async () => {
    const config = DataPeek.Config({}) as Required<DataPeek.Config>
    const failing = {
      stat: async () => ({ type: 'file', size: SAMPLE.length }),
      readByteRange: async (_target: unknown, range: { offset: number; length: number }) => {
        if (range.offset > 0) throw new Error('disk gone')
        return SAMPLE.subarray(0, range.length)
      },
    } as never
    await expect(DataPeek.peek(failing, 'x.wasm' as never, 'x.wasm', { path: 'x.wasm' }, SETTINGS, config)).rejects.toThrow('disk gone')
  })

  it('describes an executable, an unknown binary, and a hex dump at an offset', async () => {
    const elf = new Uint8Array(4096)
    elf.set(ELF(2, 1))
    elf.set(new TextEncoder().encode('GLIBC_2.34\u0000/lib64/ld-linux-x86-64.so.2'), 600)
    const noise = Uint8Array.from({ length: 4096 }, (_unused, index) => (index * 167 + 13) % 256)
    const root = await project({ 'app': elf, 'blob.bin': noise, 'pic.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]) })
    const ctx = await setup(root, { hexBytes: 32, stringScanBytes: 2048, maxStrings: 1 })
    const app = (await peek(ctx, { path: 'app' })).text.split('\n')
    expect(app.slice(0, 6)).toEqual([
      'app: binary, 4.1 KB',
      'Identified as ELF executable or library.',
      'ELF 64-bit little-endian, shared object or PIE executable, x86-64.',
      'Entropy over the first 2.0 KB: 0.26 bits per byte.',
      'Printable strings of 6+ characters in the first 2.0 KB: 2; the first 1:',
      '- "GLIBC_2.34"',
    ])
    expect(app.at(-1)).toBe('Pass at with a byte offset, such as 0x1000, to dump another part.')
    const blob = (await peek(ctx, { path: 'blob.bin' })).text
    expect(blob).toContain('Not identified by its first bytes.')
    expect(blob).toContain('bits per byte, as compressed or encrypted data have.')
    const pic = (await peek(ctx, { path: 'pic.png' })).text.split('\n')
    expect(pic).toEqual([
      'pic.png: binary, 8 B',
      'Identified as PNG image.',
      'For this kind, read_image shows it.',
      'Entropy over the whole file: 2.00 bits per byte.',
      'First 8 bytes:',
      '00000000  89 50 4e 47 00 00 00 00                          .PNG....',
    ])
    const quiet = await setup(root, { maxStrings: 0 })
    expect((await peek(quiet, { path: 'app' })).text).toContain('in the whole file: 2\nFirst 256 bytes:')
    expect((await peek(ctx, { path: 'app', at: '0x258' })).text).toBe([
      'app: binary, 4.1 KB',
      '32 bytes from offset 0x258:',
      '00000258  47 4c 49 42 43 5f 32 2e 33 34 00 2f 6c 69 62 36  GLIBC_2.34./lib6',
      '00000268  34 2f 6c 64 2d 6c 69 6e 75 78 2d 78 38 36 2d 36  4/ld-linux-x86-6',
    ].join('\n'))
    expect((await peek(ctx, { path: 'app', at: 'start' })).isError).toBe(true)
  })
})
