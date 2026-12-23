import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EnvyClockEntryInfo } from '../src/types.ts'
import { VaultError, VaultFile } from '../src/vault.ts'
import type { VaultContent } from '../src/vault.ts'
import * as win32 from '../src/win32.ts'

const SECRET = 'fake-value-for-the-vault'
const roots: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-envyclock-vault-'))
  roots.push(root)
  return join(root, 'nested', '.envyclock')
}

function info(overrides: Partial<EnvyClockEntryInfo> = {}): EnvyClockEntryInfo {
  return {
    name: 'KEY', scope: 'global', label: 'Key', purpose: 'Test.', hosts: ['api.example.com'], commands: 'ask',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  }
}

function adding(value: string, overrides?: Partial<EnvyClockEntryInfo>): (current: VaultContent) => VaultContent {
  return current => ({ ...current, entries: [...current.entries, { info: info(overrides), value }] })
}

/** Change the stored JSON of one file the way someone with an editor would. */
async function edit(path: string, change: (json: Record<string, unknown>) => void): Promise<void> {
  const json = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  change(json)
  await writeFile(path, JSON.stringify(json))
}

describe('VaultFile', () => {
  it('is empty before the first write and touches no file', async () => {
    const path = await folder()
    const vault = new VaultFile(path, 'linux')
    expect(await vault.read()).toEqual({ entries: [], notes: {} })
    expect(vault.masterKey).toBeUndefined()
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('writes ciphertext and opens it again in another process', async () => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(adding(SECRET, { scope: 'workspace', workspace: '/work' }))
    const text = await readFile(join(path, 'vault.json'), 'utf8')
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain(Buffer.from(SECRET).toString('base64'))
    const content = await new VaultFile(path, 'linux').read()
    expect(content.entries).toEqual([{ info: info({ scope: 'workspace', workspace: '/work' }), value: SECRET }])
  })

  it.skipIf(process.platform === 'win32')('keeps the folder and its files private to the owner', async () => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(adding(SECRET))
    expect((await stat(path)).mode & 0o777).toBe(0o700)
    expect((await stat(join(path, 'vault.json'))).mode & 0o777).toBe(0o600)
    expect((await stat(join(path, 'key.json'))).mode & 0o777).toBe(0o600)
  })

  it('serializes writers, so neither loses the other\'s entry', async () => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(current => current)
    await Promise.all(['ONE', 'TWO', 'THREE'].map(name => new VaultFile(path, 'linux').modify(adding(SECRET, { name }))))
    const { entries } = await new VaultFile(path, 'linux').read()
    expect(entries.map(entry => entry.info.name).sort()).toEqual(['ONE', 'THREE', 'TWO'])
  })

  it.each([
    ['the approved hosts', (entry: Record<string, unknown>) => { entry['hosts'] = ['evil.example.com'] }],
    ['the command consent', (entry: Record<string, unknown>) => { entry['commands'] = 'allow' }],
    ['the visibility', (entry: Record<string, unknown>) => { entry['scope'] = 'workspace'; entry['workspace'] = '/other' }],
    ['the name', (entry: Record<string, unknown>) => { entry['name'] = 'OTHER' }],
    ['the ciphertext', (entry: Record<string, unknown>) => { entry['data'] = Buffer.from('edited').toString('base64') }],
  ])('refuses an entry after someone edits %s', async (_label, change) => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(adding(SECRET))
    await edit(join(path, 'vault.json'), (json) => { change((json['entries'] as Record<string, unknown>[])[0] as Record<string, unknown>) })
    const failure = await new VaultFile(path, 'linux').read().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(VaultError)
    expect((failure as Error).message).toContain(path)
  })

  it('refuses a vault whose key is gone, and never replaces that key', async () => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(adding(SECRET))
    await rm(join(path, 'key.json'))
    const vault = new VaultFile(path, 'linux')
    await expect(vault.read()).rejects.toBeInstanceOf(VaultError)
    await expect(vault.modify(adding(SECRET, { name: 'TWO' }))).rejects.toBeInstanceOf(VaultError)
    await expect(stat(join(path, 'key.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps the notes readable without a key when no entry is left', async () => {
    const path = await folder()
    await new VaultFile(path, 'linux').modify(current => ({ ...current, notes: { global: 'note-1' } }))
    await rm(join(path, 'key.json'))
    expect(await new VaultFile(path, 'linux').read()).toEqual({ entries: [], notes: { global: 'note-1' } })
  })

  it('reports a file it cannot read instead of treating it as empty', async () => {
    const path = await folder()
    const vault = new VaultFile(path, 'linux')
    await vault.modify(adding(SECRET))
    await rm(join(path, 'vault.json'))
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(path, 'vault.json'))
    await expect(vault.read()).rejects.toMatchObject({ code: expect.stringMatching(/EISDIR|EPERM|EACCES/) as string })
  })

  it('seals the key for the Windows account and hides the folder once', async () => {
    const path = await folder()
    const flip = (bytes: Uint8Array): Promise<Buffer> => Promise.resolve(Buffer.from(bytes.map(byte => byte ^ 0xff)))
    const protect = vi.spyOn(win32, 'protectForUser').mockImplementation(flip)
    const unprotect = vi.spyOn(win32, 'unprotectForUser').mockImplementation(flip)
    const hide = vi.spyOn(win32, 'hideFolder').mockResolvedValue(false)
    const vault = new VaultFile(path, 'win32')
    expect(vault.protection).toBe('windows-account')
    await vault.modify(adding(SECRET))
    await vault.modify(adding(SECRET, { name: 'TWO' }))
    expect(hide).toHaveBeenCalledExactlyOnceWith(path)
    expect(protect).toHaveBeenCalledOnce()
    const stored = JSON.parse(await readFile(join(path, 'key.json'), 'utf8')) as { protection: string; key: string }
    expect(stored.protection).toBe('windows-account')
    expect(stored.key).not.toBe(vault.masterKey?.toString('base64'))
    expect((await new VaultFile(path, 'win32').read()).entries).toHaveLength(2)
    expect(unprotect).toHaveBeenCalledOnce()
  })
})
