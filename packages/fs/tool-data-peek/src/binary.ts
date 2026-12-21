/**
 * A description of a binary file that no other reader covers: what its first bytes identify it as,
 * the header fields of ELF, PE, and Mach-O executables, the printable strings and byte entropy of a
 * bounded leading range, and a hex dump of the start or of a requested offset.
 * @module @eddym06/traceagent-tool-data-peek/binary
 */

/** A file kind recognised by its first bytes. */
export interface BinaryKind {
  readonly name: string
  /** A tool that reads this kind better, when there is one. */
  readonly hint?: string
}

const ascii = (head: Uint8Array, offset: number, length: number): string =>
  String.fromCharCode(...head.subarray(offset, offset + length))

const startsWith = (head: Uint8Array, bytes: readonly number[], offset = 0): boolean =>
  bytes.every((byte, index) => head[offset + index] === byte)

const DOCUMENT = 'read_document converts it to text'
const IMAGE = 'read_image shows it'

const SIGNATURES: ReadonlyArray<{ readonly bytes: readonly number[]; readonly kind: BinaryKind; readonly offset?: number }> = [
  { bytes: [0x7f, 0x45, 0x4c, 0x46], kind: { name: 'ELF executable or library' } },
  { bytes: [0x4d, 0x5a], kind: { name: 'DOS/PE executable' } },
  { bytes: [0xcf, 0xfa, 0xed, 0xfe], kind: { name: 'Mach-O executable (64-bit)' } },
  { bytes: [0xce, 0xfa, 0xed, 0xfe], kind: { name: 'Mach-O executable (32-bit)' } },
  { bytes: [0xca, 0xfe, 0xba, 0xbe], kind: { name: 'Mach-O universal binary or Java class file' } },
  { bytes: [0x50, 0x4b, 0x03, 0x04], kind: { name: 'ZIP archive (also .jar, .docx, .xlsx, .apk)', hint: DOCUMENT } },
  { bytes: [0x1f, 0x8b], kind: { name: 'gzip compressed data' } },
  { bytes: [0x42, 0x5a, 0x68], kind: { name: 'bzip2 compressed data' } },
  { bytes: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], kind: { name: 'xz compressed data' } },
  { bytes: [0x28, 0xb5, 0x2f, 0xfd], kind: { name: 'Zstandard compressed data' } },
  { bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], kind: { name: '7-Zip archive' } },
  { bytes: [0x75, 0x73, 0x74, 0x61, 0x72], offset: 257, kind: { name: 'tar archive' } },
  { bytes: [0x89, 0x50, 0x4e, 0x47], kind: { name: 'PNG image', hint: IMAGE } },
  { bytes: [0xff, 0xd8, 0xff], kind: { name: 'JPEG image', hint: IMAGE } },
  { bytes: [0x47, 0x49, 0x46, 0x38], kind: { name: 'GIF image', hint: IMAGE } },
  { bytes: [0x25, 0x50, 0x44, 0x46], kind: { name: 'PDF document', hint: DOCUMENT } },
  { bytes: [0x4f, 0x67, 0x67, 0x53], kind: { name: 'Ogg media' } },
  { bytes: [0x1a, 0x45, 0xdf, 0xa3], kind: { name: 'Matroska or WebM media' } },
]

/**
 * What the first bytes identify a file as.
 * @param head - the file's first bytes (at least 262 for tar)
 * @returns the kind, or undefined when no signature matches
 */
export function identify(head: Uint8Array): BinaryKind | undefined {
  return SIGNATURES.find(entry => startsWith(head, entry.bytes, entry.offset ?? 0))?.kind
}

/**
 * Whether bytes look like binary data rather than text: they hold a NUL byte, or more than one in
 * ten bytes is a control character other than tab, newline, carriage return, or form feed.
 * @param head - the file's first bytes
 * @returns true for binary data
 */
export function looksBinary(head: Uint8Array): boolean {
  if (head.length === 0) return false
  let control = 0
  for (const byte of head) {
    if (byte === 0) return true
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d && byte !== 0x0c) control += 1
  }
  return control * 10 > head.length
}

const ELF_TYPES: Readonly<Record<number, string>> = { 1: 'relocatable object', 2: 'executable', 3: 'shared object or PIE executable', 4: 'core dump' }
const ELF_MACHINES: Readonly<Record<number, string>> = {
  0x03: 'x86', 0x08: 'MIPS', 0x14: 'PowerPC', 0x15: 'PowerPC 64', 0x28: 'ARM', 0x3e: 'x86-64', 0xb7: 'AArch64', 0xf3: 'RISC-V', 0x102: 'LoongArch',
}
const PE_MACHINES: Readonly<Record<number, string>> = { 0x14c: 'x86', 0x8664: 'x86-64', 0xaa64: 'ARM64', 0x1c0: 'ARM', 0x1c4: 'ARM Thumb-2' }
const PE_SUBSYSTEMS: Readonly<Record<number, string>> = { 1: 'native', 2: 'Windows GUI', 3: 'Windows console', 10: 'EFI application' }
const MACHO_CPUS: Readonly<Record<number, string>> = { 7: 'x86', 0x01000007: 'x86-64', 12: 'ARM', 0x0100000c: 'ARM64' }
const MACHO_TYPES: Readonly<Record<number, string>> = { 1: 'object file', 2: 'executable', 6: 'dynamic library', 8: 'bundle' }

const named = (table: Readonly<Record<number, string>>, value: number): string => table[value] ?? `0x${value.toString(16)}`

/**
 * The header fields of an ELF, PE, or Mach-O executable.
 * @param head - the file's first bytes
 * @param read - reads more bytes, for the PE header that the DOS header points to
 * @returns one line of facts, or undefined for any other file
 */
export async function executableFacts(
  head: Uint8Array,
  read: (offset: number, length: number) => Promise<Uint8Array>,
): Promise<string | undefined> {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  if (startsWith(head, [0x7f, 0x45, 0x4c, 0x46]) && head.length >= 24) {
    const bits = head[4] === 2 ? 64 : 32
    const little = head[5] !== 2
    const type = view.getUint16(16, little)
    const machine = view.getUint16(18, little)
    return `ELF ${String(bits)}-bit ${little ? 'little' : 'big'}-endian, ${named(ELF_TYPES, type)}, ${named(ELF_MACHINES, machine)}.`
  }
  if (startsWith(head, [0x4d, 0x5a]) && head.length >= 64) {
    const at = view.getUint32(0x3c, true)
    const pe = await read(at, 24 + 70)
    if (ascii(pe, 0, 4) !== 'PE\u0000\u0000' || pe.length < 24 + 70) return 'DOS executable with no PE header.'
    const peView = new DataView(pe.buffer, pe.byteOffset, pe.byteLength)
    const machine = peView.getUint16(4, true)
    const dll = (peView.getUint16(22, true) & 0x2000) !== 0
    const optional = peView.getUint16(24, true)
    const format = optional === 0x20b ? 'PE32+' : 'PE32'
    const subsystem = peView.getUint16(24 + 68, true)
    return `${format} ${dll ? 'DLL' : 'executable'}, ${named(PE_MACHINES, machine)}, ${named(PE_SUBSYSTEMS, subsystem)}.`
  }
  const machoLittle = startsWith(head, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(head, [0xce, 0xfa, 0xed, 0xfe])
  if (machoLittle && head.length >= 16) {
    return `Mach-O ${head[0] === 0xcf ? '64' : '32'}-bit, ${named(MACHO_TYPES, view.getUint32(12, true))}, ${named(MACHO_CPUS, view.getUint32(4, true))}.`
  }
  return undefined
}

/** Printable strings and byte entropy of a range. */
export interface ByteStats {
  /** Runs of printable ASCII of at least `minLength`, in order. */
  readonly strings: readonly string[]
  /** How many such runs the range holds, including those not kept. */
  readonly total: number
  /** Shannon entropy in bits per byte, 0 to 8. */
  readonly entropy: number
}

/**
 * Collects printable strings and measures entropy.
 * @param bytes - the range
 * @param minLength - shortest run kept as a string
 * @param keep - most strings kept
 * @returns the strings, their count, and the entropy
 */
export function byteStats(bytes: Uint8Array, minLength: number, keep: number): ByteStats {
  const frequency = new Array<number>(256).fill(0)
  const strings: string[] = []
  let total = 0
  let run = ''
  const close = (): void => {
    if (run.length >= minLength) {
      total += 1
      if (strings.length < keep) strings.push(run)
    }
    run = ''
  }
  for (const byte of bytes) {
    frequency[byte] = (frequency[byte] as number) + 1
    if (byte >= 0x20 && byte < 0x7f) run += String.fromCharCode(byte)
    else close()
  }
  close()
  let entropy = 0
  for (const seen of frequency) {
    if (seen === 0) continue
    const share = seen / bytes.length
    entropy -= share * Math.log2(share)
  }
  return { strings, total, entropy }
}

/**
 * A hex dump, 16 bytes a line: the offset, the bytes in hex, and the printable ones as text.
 * @param bytes - the bytes
 * @param start - the file offset of the first byte
 * @returns the lines
 */
export function hexDump(bytes: Uint8Array, start: number): string[] {
  const out: string[] = []
  for (let line = 0; line < bytes.length; line += 16) {
    const row = bytes.subarray(line, line + 16)
    const hex = Array.from(row, byte => byte.toString(16).padStart(2, '0')).join(' ')
    const text = Array.from(row, byte => (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.')).join('')
    out.push(`${(start + line).toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${text}`)
  }
  return out
}

/**
 * Reads a byte offset written in decimal or as `0x` hex.
 * @param at - the text
 * @param size - the file size, which the offset must be below
 * @returns the offset
 */
export function byteOffset(at: string, size: number): number {
  const text = at.trim().toLowerCase()
  const offset = /^0x[0-9a-f]+$/.test(text) ? Number.parseInt(text.slice(2), 16) : /^\d+$/.test(text) ? Number(text) : Number.NaN
  if (!Number.isSafeInteger(offset)) throw new Error(`at must be a byte offset for a binary file, such as 4096 or 0x1000; got ${JSON.stringify(at)}.`)
  if (offset >= size) throw new Error(`offset ${String(offset)} is past the end of the file (${String(size)} bytes).`)
  return offset
}
