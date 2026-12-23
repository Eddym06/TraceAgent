/**
 * Windows data protection for the vault's master key, and the hidden folder
 * attribute. Koffi loads lazily, so other systems never open Win32 libraries.
 * @module @eddym06/traceagent-envyclock/win32
 */

import { toNamespacedPath } from 'node:path'

/** `DATA_BLOB` as Koffi reads and writes it. */
interface DataBlob {
  cbData: number
  pbData: unknown
}

type CryptData = (
  input: DataBlob,
  description: null,
  entropy: DataBlob,
  reserved: null,
  prompt: null,
  flags: number,
  output: DataBlob,
) => number

interface Bindings {
  readonly protect: CryptData
  readonly unprotect: CryptData
  readonly localFree: (memory: unknown) => unknown
  readonly setFileAttributes: (path: string, attributes: number) => number
  readonly getLastError: () => number
  readonly read: (memory: unknown, length: number) => Uint8Array
}

/** Fail instead of opening a dialog: the harness may run without a desktop session. */
const CRYPTPROTECT_UI_FORBIDDEN = 0x1
const FILE_ATTRIBUTE_HIDDEN = 0x2

/** Mixed into the protection so another program's sealed blob is never accepted as this vault's key. */
const ENTROPY = Buffer.from('traceagent-envyclock', 'utf8')

let bindings: Bindings | undefined

async function win32(): Promise<Bindings> {
  if (bindings !== undefined) return bindings
  const koffi = (await import('koffi')).default
  const crypt32 = koffi.load('crypt32.dll')
  const kernel32 = koffi.load('kernel32.dll')
  const blob = koffi.struct('TA_ENVYCLOCK_DATA_BLOB', { cbData: 'uint32', pbData: 'void *' })
  const input = koffi.pointer(blob)
  const signature = [input, 'str16', input, 'void *', 'void *', 'uint32', koffi.out(koffi.pointer(blob))]
  bindings = {
    protect: crypt32.func('__stdcall', 'CryptProtectData', 'int', signature) as CryptData,
    unprotect: crypt32.func('__stdcall', 'CryptUnprotectData', 'int', signature) as CryptData,
    localFree: kernel32.func('__stdcall', 'LocalFree', 'void *', ['void *']) as Bindings['localFree'],
    setFileAttributes: kernel32.func('__stdcall', 'SetFileAttributesW', 'int', ['str16', 'uint32']) as Bindings['setFileAttributes'],
    getLastError: kernel32.func('__stdcall', 'GetLastError', 'uint32', []) as Bindings['getLastError'],
    read: (memory, length) => koffi.decode(memory, 'uint8', length) as Uint8Array,
  }
  return bindings
}

function transform(api: Bindings, call: CryptData, name: string, bytes: Uint8Array): Buffer {
  const output: DataBlob = { cbData: 0, pbData: null }
  const succeeded = call(
    { cbData: bytes.length, pbData: bytes },
    null,
    { cbData: ENTROPY.length, pbData: ENTROPY },
    null,
    null,
    CRYPTPROTECT_UI_FORBIDDEN,
    output,
  )
  if (succeeded === 0) throw new Error(`${name} failed (Win32 ${String(api.getLastError())})`)
  try {
    return Buffer.from(api.read(output.pbData, output.cbData))
  } finally {
    api.localFree(output.pbData)
  }
}

/**
 * Seal bytes for the signed-in Windows user.
 * @param bytes - plain bytes.
 * @returns the sealed blob.
 */
export async function protectForUser(bytes: Uint8Array): Promise<Buffer> {
  const api = await win32()
  return transform(api, api.protect, 'CryptProtectData', bytes)
}

/**
 * Open a blob sealed by {@link protectForUser}.
 * @param blob - the sealed blob.
 * @returns the plain bytes.
 * @throws when another user, another machine, or another program sealed it.
 */
export async function unprotectForUser(blob: Uint8Array): Promise<Buffer> {
  const api = await win32()
  return transform(api, api.unprotect, 'CryptUnprotectData', blob)
}

/**
 * Give a folder the hidden attribute, so file managers leave it out by default.
 * @param path - existing folder.
 * @returns whether Windows accepted the attribute.
 */
export async function hideFolder(path: string): Promise<boolean> {
  const api = await win32()
  return api.setFileAttributes(toNamespacedPath(path), FILE_ATTRIBUTE_HIDDEN) !== 0
}
