/**
 * A small read-only reader for WebAssembly binaries: the section list, the imports and exports with
 * their function signatures, and the memory, table, and start entries. Section headers are read one
 * at a time from the file; only the sections that are described (type, import, function, table,
 * memory, export, start) are read whole, and each only when it is within the caller's byte limit.
 * @module @eddym06/traceagent-tool-data-peek/wasm
 */

import type { ReadRange } from './sqlite.ts'

/** The four bytes every WebAssembly binary starts with: `\0asm`. */
export const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d] as const

/** The standard section names by id. */
export const SECTION_NAMES: readonly string[] = [
  'custom', 'type', 'import', 'function', 'table', 'memory', 'global', 'export', 'start', 'element', 'code', 'data', 'data count', 'tag',
]

const KIND_NAMES = ['func', 'table', 'memory', 'global', 'tag'] as const

/** What an import or export refers to. */
export type ExternKind = typeof KIND_NAMES[number]

/** One section as its header gives it. */
export interface WasmSection {
  readonly id: number
  /** The standard name, or the custom section's own name. */
  readonly name: string
  /** Where the payload starts. */
  readonly offset: number
  readonly size: number
}

/** One import. `detail` is the signature for a function and the limits for a memory or table. */
export interface WasmImport {
  readonly module: string
  readonly name: string
  readonly kind: ExternKind
  readonly detail: string
}

/** One export. `detail` is the signature for a function, as far as the type section was read. */
export interface WasmExport {
  readonly name: string
  readonly kind: ExternKind
  readonly index: number
  readonly detail: string
}

/** What the reader learned about one binary. */
export interface WasmModule {
  /** `module` for a core module (version 1), `component` for a component-model binary. */
  readonly layer: 'module' | 'component'
  readonly version: number
  readonly sections: readonly WasmSection[]
  /** Entry counts of the vector sections, by section id. */
  readonly counts: ReadonlyMap<number, number>
  readonly imports: readonly WasmImport[]
  readonly exports: readonly WasmExport[]
  /** Memories and tables the module defines itself, as `memory 0: …` lines. */
  readonly defined: readonly string[]
  readonly start?: number
  /** Sections not read whole because they are above the byte limit. */
  readonly skipped: readonly string[]
}

/** A cursor over one section's payload. */
export class WasmCursor {
  /** Index of the next byte to read. */
  position = 0
  /**
   * Wraps a payload.
   * @param bytes - the payload
   */
  constructor(readonly bytes: Uint8Array) {}

  /**
   * Reads one byte.
   * @returns the byte
   */
  byte(): number {
    const value = this.bytes[this.position]
    if (value === undefined) throw new RangeError('the section ends early')
    this.position += 1
    return value
  }

  /**
   * Reads an unsigned LEB128 number of up to 64 bits.
   * @returns the value; above 2^53 it loses precision, which only the shown limits could reach
   */
  u(): number {
    let value = 0
    let scale = 1
    for (let index = 0; index < 10; index += 1) {
      const byte = this.byte()
      value += (byte & 0x7f) * scale
      if ((byte & 0x80) === 0) return value
      scale *= 128
    }
    throw new RangeError('a number is longer than 10 bytes')
  }

  /**
   * Reads a length-prefixed UTF-8 name.
   * @returns the name
   */
  name(): string {
    const length = this.u()
    if (this.position + length > this.bytes.length) throw new RangeError('a name runs past the section')
    const text = new TextDecoder().decode(this.bytes.subarray(this.position, this.position + length))
    this.position += length
    return text
  }
}

const VALUE_TYPES: Readonly<Record<number, string>> = {
  0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref',
}

/**
 * Reads one value type, including the typed-reference forms `(ref ht)` and `(ref null ht)`.
 * @param cursor - positioned at the type
 * @returns its name
 */
export function valueType(cursor: WasmCursor): string {
  const code = cursor.byte()
  const known = VALUE_TYPES[code]
  if (known !== undefined) return known
  if (code === 0x63 || code === 0x64) {
    // The heap type is a signed LEB128 (s33); its value is not named here.
    while ((cursor.byte() & 0x80) !== 0) { /* skip the remaining LEB128 bytes */ }
    return code === 0x63 ? 'ref null' : 'ref'
  }
  return `type 0x${code.toString(16)}`
}

/**
 * Reads limits (memory or table sizes): a flag byte, the minimum, and the maximum when the flag says so.
 * @param cursor - positioned at the flag byte
 * @returns the minimum, the maximum if present, and whether the memory is shared
 */
export function limits(cursor: WasmCursor): { min: number; max?: number; shared: boolean } {
  const flags = cursor.byte()
  const min = cursor.u()
  const max = (flags & 0x01) === 0 ? undefined : cursor.u()
  return { min, ...max === undefined ? {} : { max }, shared: (flags & 0x02) !== 0 }
}

const PAGE_BYTES = 65_536

/**
 * Describes memory limits in pages and bytes.
 * @param value - the limits
 * @param bytes - formats a byte count
 * @returns the text, such as `2 pages (131 KB), max 10 pages (655 KB)`
 */
export function memoryText(value: { min: number; max?: number; shared: boolean }, bytes: (count: number) => string): string {
  const pages = (count: number): string => `${String(count)} page${count === 1 ? '' : 's'} (${bytes(count * PAGE_BYTES)})`
  return `${pages(value.min)}${value.max === undefined ? ', no maximum' : `, max ${pages(value.max)}`}${value.shared ? ', shared' : ''}`
}

const tableText = (element: string, value: { min: number; max?: number }): string =>
  `${element}, ${String(value.min)} entries${value.max === undefined ? '' : `, max ${String(value.max)}`}`

/**
 * Reads the type section's function signatures; any other composite type (from the GC proposal)
 * ends the reading, and the signatures after it are unknown.
 * @param cursor - positioned at the section's entry count
 * @returns the signatures by type index, such as `(i32, i32) -> i32`
 */
export function functionTypes(cursor: WasmCursor): string[] {
  const types: string[] = []
  const entries = cursor.u()
  for (let index = 0; index < entries; index += 1) {
    if (cursor.byte() !== 0x60) return types
    const params = Array.from({ length: cursor.u() }, () => valueType(cursor))
    const results = Array.from({ length: cursor.u() }, () => valueType(cursor))
    const result = results.length === 0 ? '()' : results.length === 1 ? results[0] as string : `(${results.join(', ')})`
    types.push(`(${params.join(', ')}) -> ${result}`)
  }
  return types
}

const signature = (types: readonly string[], index: number): string => types[index] ?? `type ${String(index)}`

/**
 * Reads the import section.
 * @param cursor - positioned at the section's entry count
 * @param types - the signatures by type index
 * @param bytes - formats a byte count
 * @returns the imports, and the type index of each imported function in order
 */
export function readImports(
  cursor: WasmCursor,
  types: readonly string[],
  bytes: (count: number) => string,
): { imports: WasmImport[]; functions: number[] } {
  const imports: WasmImport[] = []
  const functions: number[] = []
  const entries = cursor.u()
  for (let index = 0; index < entries; index += 1) {
    const module = cursor.name()
    const name = cursor.name()
    const code = cursor.byte()
    const kind = KIND_NAMES[code]
    if (kind === undefined) throw new RangeError(`import ${module}.${name} has an unknown kind 0x${code.toString(16)}`)
    let detail: string
    switch (kind) {
      case 'func': {
        const type = cursor.u()
        functions.push(type)
        detail = signature(types, type)
        break
      }
      case 'table': {
        const element = valueType(cursor)
        detail = tableText(element, limits(cursor))
        break
      }
      case 'memory':
        detail = memoryText(limits(cursor), bytes)
        break
      case 'global': {
        const type = valueType(cursor)
        detail = `${cursor.byte() === 1 ? 'mutable ' : ''}${type}`
        break
      }
      case 'tag':
        cursor.byte()
        detail = signature(types, cursor.u())
        break
    }
    imports.push({ module, name, kind, detail })
  }
  return { imports, functions }
}

/**
 * Reads a WebAssembly binary's header and sections.
 * @param read - reads bytes of the file
 * @param size - the file size
 * @param maxSectionBytes - largest described section read whole; a larger one is only listed
 * @param maxSections - most sections read; a binary with more is refused as damaged
 * @param bytes - formats a byte count
 * @returns what the binary declares
 */
export async function readWasm(
  read: ReadRange,
  size: number,
  maxSectionBytes: number,
  maxSections: number,
  bytes: (count: number) => string,
): Promise<WasmModule> {
  if (size < 8) throw new RangeError('the file is shorter than the 8-byte header')
  const header = await read(0, 8)
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const version = view.getUint16(4, true)
  const layer = view.getUint16(6, true) === 0 ? 'module' : 'component'
  const sections: WasmSection[] = []
  let offset = 8
  while (offset < size) {
    if (sections.length === maxSections) throw new RangeError(`it has more than ${String(maxSections)} sections`)
    const head = new WasmCursor(await read(offset, Math.min(15, size - offset)))
    const id = head.byte()
    const length = head.u()
    const start = offset + head.position
    if (start + length > size) throw new RangeError(`section ${String(sections.length + 1)} runs past the end of the file`)
    let name = SECTION_NAMES[id] ?? `unknown ${String(id)}`
    if (id === 0 && layer === 'module') name = new WasmCursor(await read(start, Math.min(length, 5 + 256))).name()
    sections.push({ id, name, offset: start, size: length })
    offset = start + length
  }
  if (layer === 'component') return { layer, version, sections, counts: new Map(), imports: [], exports: [], defined: [], skipped: [] }

  const skipped: string[] = []
  const payload = async (id: number): Promise<WasmCursor | undefined> => {
    const section = sections.find(entry => entry.id === id)
    if (section === undefined) return undefined
    if (section.size > maxSectionBytes) {
      skipped.push(section.name)
      return undefined
    }
    return new WasmCursor(await read(section.offset, section.size))
  }
  const counts = new Map<number, number>()
  for (const section of sections) {
    // Every standard section except custom and start begins with its entry count.
    if (section.id !== 0 && section.id !== 8 && section.id < SECTION_NAMES.length) {
      counts.set(section.id, new WasmCursor(await read(section.offset, Math.min(section.size, 10))).u())
    }
  }

  const typeCursor = await payload(1)
  const types = typeCursor === undefined ? [] : functionTypes(typeCursor)
  const importCursor = await payload(2)
  const { imports, functions } = importCursor === undefined ? { imports: [], functions: [] } : readImports(importCursor, types, bytes)
  const functionCursor = await payload(3)
  if (functionCursor !== undefined) {
    const entries = functionCursor.u()
    for (let index = 0; index < entries; index += 1) functions.push(functionCursor.u())
  }
  const defined: string[] = []
  const importedOf = (kind: ExternKind): number => imports.filter(entry => entry.kind === kind).length
  const tableCursor = await payload(4)
  if (tableCursor !== undefined) {
    const entries = tableCursor.u()
    for (let index = 0; index < entries; index += 1) {
      const element = valueType(tableCursor)
      defined.push(`table ${String(importedOf('table') + index)}: ${tableText(element, limits(tableCursor))}`)
    }
  }
  const memoryCursor = await payload(5)
  if (memoryCursor !== undefined) {
    const entries = memoryCursor.u()
    for (let index = 0; index < entries; index += 1) {
      defined.push(`memory ${String(importedOf('memory') + index)}: ${memoryText(limits(memoryCursor), bytes)}`)
    }
  }
  const exports: WasmExport[] = []
  const exportCursor = await payload(7)
  if (exportCursor !== undefined) {
    const entries = exportCursor.u()
    for (let index = 0; index < entries; index += 1) {
      const name = exportCursor.name()
      const code = exportCursor.byte()
      const kind = KIND_NAMES[code]
      if (kind === undefined) throw new RangeError(`export ${name} has an unknown kind 0x${code.toString(16)}`)
      const target = exportCursor.u()
      const type = kind === 'func' ? functions[target] : undefined
      exports.push({ name, kind, index: target, detail: type === undefined ? `${kind} ${String(target)}` : `func ${signature(types, type)}` })
    }
  }
  const startCursor = await payload(8)
  const start = startCursor?.u()
  return { layer, version, sections, counts, imports, exports, defined, ...start === undefined ? {} : { start }, skipped }
}

/**
 * Whether the first bytes are a WebAssembly header.
 * @param head - the file's first bytes
 * @returns true for `\0asm`
 */
export function isWasm(head: Uint8Array): boolean {
  return WASM_MAGIC.every((byte, index) => head[index] === byte)
}
