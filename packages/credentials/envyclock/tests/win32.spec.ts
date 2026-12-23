/** The Win32 calls against a scripted Koffi: argument layout, failure reporting, and release of the returned memory. */

import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Blob { cbData: number; pbData: Uint8Array | null }

const calls = vi.hoisted(() => ({
  libraries: [] as string[],
  freed: [] as unknown[],
  attributes: [] as unknown[][],
  succeed: true,
}))

vi.mock('koffi', () => {
  const transform = (
    input: Blob, _description: null, entropy: Blob, _reserved: null, _prompt: null, flags: number, output: Blob,
  ): number => {
    if (!calls.succeed || flags !== 1 || entropy.cbData === 0) return 0
    output.pbData = Uint8Array.from(input.pbData as Uint8Array, byte => byte ^ 0x5a)
    output.cbData = input.cbData
    return 1
  }
  const functions: Record<string, unknown> = {
    CryptProtectData: transform,
    CryptUnprotectData: transform,
    LocalFree: (memory: unknown) => { calls.freed.push(memory); return null },
    SetFileAttributesW: (...args: unknown[]) => { calls.attributes.push(args); return calls.succeed ? 1 : 0 },
    GetLastError: () => 13,
  }
  return {
    default: {
      load: (library: string) => {
        calls.libraries.push(library)
        return { func: (_convention: string, name: string) => functions[name] }
      },
      struct: (name: string) => name,
      pointer: (type: string) => `${type} *`,
      out: (type: string) => `_Out_ ${type}`,
      decode: (memory: Uint8Array, _type: string, length: number) => memory.slice(0, length),
    },
  }
})

const { hideFolder, protectForUser, unprotectForUser } = await import('../src/win32.ts')

describe('win32 data protection', () => {
  beforeEach(() => {
    calls.succeed = true
    calls.freed.length = 0
    calls.attributes.length = 0
  })

  it('round-trips bytes, frees what Windows allocated, and loads each library once', async () => {
    const plain = Buffer.from('fake master key')
    const sealed = await protectForUser(plain)
    expect(sealed.equals(plain)).toBe(false)
    expect((await unprotectForUser(sealed)).equals(plain)).toBe(true)
    expect(calls.freed).toHaveLength(2)
    expect(calls.libraries).toEqual(['crypt32.dll', 'kernel32.dll'])
  })

  it('names the failed call and its Win32 code', async () => {
    calls.succeed = false
    await expect(unprotectForUser(Buffer.from('foreign'))).rejects.toThrow('CryptUnprotectData failed (Win32 13)')
    expect(calls.freed).toEqual([])
  })

  it('sets the hidden attribute and reports a refusal', async () => {
    expect(await hideFolder('/vault')).toBe(true)
    expect(calls.attributes[0]?.[1]).toBe(2)
    calls.succeed = false
    expect(await hideFolder('/vault')).toBe(false)
  })
})
