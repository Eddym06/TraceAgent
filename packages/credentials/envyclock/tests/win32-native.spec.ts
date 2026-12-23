/** The same calls against Windows itself; other systems have no such API to call. */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hideFolder, protectForUser, unprotectForUser } from '../src/win32.ts'

describe.runIf(process.platform === 'win32')('win32 data protection on Windows', () => {
  it('opens only what it sealed', async () => {
    const plain = Buffer.from('fake master key 0123456789abcdef')
    const sealed = await protectForUser(plain)
    expect(sealed.includes(plain)).toBe(false)
    expect((await unprotectForUser(sealed)).equals(plain)).toBe(true)
    sealed[sealed.length - 1] = (sealed[sealed.length - 1] as number) ^ 1
    await expect(unprotectForUser(sealed)).rejects.toThrow(/CryptUnprotectData failed/)
  })

  it('hides a folder', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'ta-envyclock-hidden-'))
    try {
      expect(await hideFolder(folder)).toBe(true)
      expect(execFileSync('attrib', [folder], { encoding: 'utf8' })).toMatch(/^[ A-Z]*H[ A-Z]* [A-Z]:/)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
