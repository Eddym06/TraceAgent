import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EnvFiles, isEnvFile, namesEnvFile } from '../src/envfiles.ts'

let root: string
let files: EnvFiles
const vault = new Map<string, string>()

beforeEach(() => {
  // The native one also spells out the short folder names Windows uses.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ta-envfiles-')))
  vault.clear()
  files = new EnvFiles(() => vault, () => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function write(name: string, text: string): string {
  mkdirSync(join(root, name, '..'), { recursive: true })
  writeFileSync(join(root, name), text)
  return join(root, name)
}

describe('which files hold settings', () => {
  it.each(['.env', '.env.local', 'web\\.env.production', '.env-dev', 'prod.env', '.envrc', '.dev.vars'])('takes %s', (path) => {
    expect(isEnvFile(path)).toBe(true)
    expect(namesEnvFile(`cat ${path} | sort`)).toBe(true)
  })

  it.each(['.env.example', '.env.sample', 'example.env', '.env.template', 'environment.ts', '.environment', 'env', 'process.env.ts.md'])('leaves %s', (path) => {
    expect(isEnvFile(path)).toBe(false)
  })
})

describe('EnvFiles', () => {
  it('finds a file by its whole path, and forgets one that is gone, whose value it goes on hiding', async () => {
    const path = write('.env', 'A_KEY=FAKE-12345\n')
    await files.refresh('', `cat ${path}`)
    expect(files.lookup('A_KEY')).toMatchObject({ value: 'FAKE-12345', path })
    rmSync(path)
    await files.refresh('', '')
    expect(files.lookup('A_KEY')).toBeUndefined()
    expect(files.everywhere()).toEqual([{ name: 'A_KEY', value: 'FAKE-12345' }])
  })

  it('sees a new file in the workspace folder at once, and one below it after a pause or when a wildcard can match it', async () => {
    // Every look at the clock is a second later, so the first search counts as a long one.
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now += 1000)
    await files.refresh(root, '')
    write('.env', 'A_KEY=FAKE-12345\n')
    write('web/.env', 'B_KEY=FAKE-23456\n')
    await files.refresh(root, 'cat ./run.*')
    expect(files.lookup('A_KEY')).toMatchObject({ value: 'FAKE-12345' })
    expect(files.lookup('B_KEY')).toBeUndefined()
    await files.refresh(root, 'cat web/.e*')
    expect(files.lookup('B_KEY')).toMatchObject({ value: 'FAKE-23456' })
    write('api/.env', 'C_KEY=FAKE-34567\n')
    now += 100_000
    await files.refresh(root, '')
    expect(files.lookup('C_KEY')).toMatchObject({ value: 'FAKE-34567' })
  })

  it('leaves out folders, large files, and those of dependencies', async () => {
    mkdirSync(join(root, '.env'))
    write('big/.env', `A_KEY=FAKE-12345\n#${'x'.repeat(1024 * 1024)}`)
    write('node_modules/x/.env', 'B_KEY=FAKE-12345\n')
    await files.refresh(root, '.env big/.env')
    expect(files.everywhere()).toEqual([])
  })

  it('knows the files of a workspace that is reached through a link, and of one that is gone', async () => {
    const path = write('real/.env', 'A_KEY=FAKE-12345\n')
    const link = join(root, 'link')
    symlinkSync(join(root, 'real'), link, 'junction')
    await files.refresh(link, '')
    expect(files.holds(link, path)).toBe(true)
    expect((await files.check(link)).map(({ name }) => name)).toEqual(['.env'])
    const gone = join(root, 'gone')
    await files.refresh(gone, '')
    expect(files.holds(gone, path)).toBe(false)
    expect(files.holds('', path)).toBe(false)
  })

  it('names a second value after the file, relative to the closest project', async () => {
    write('.env', 'A_KEY=FAKE-12345\n')
    write('apps/web/.env', 'A_KEY=FAKE-67890\n')
    await files.refresh(root, '')
    expect(files.everywhere().map(({ name }) => name)).toEqual(['A_KEY', 'A_KEY@apps/web/.env'])
    await files.refresh(join(root, 'apps/web'), '')
    files.relabel()
    expect(files.lookup('A_KEY@.env')?.value).toBe('FAKE-67890')
  })

  it('keeps the plain name for the vault, whose values can be repaired too', async () => {
    const path = write('.env', 'A_KEY=FAKE-12345\n')
    vault.set('A_KEY', 'FAKE\u200B-vault')
    await files.refresh(root, '')
    expect(files.show(path, 'A_KEY=FAKE-12345\n')).toBe('A_KEY=[EnvyLock:A_KEY@.env]\n')
    expect(files.resolve(path, '', 'A=[EnvyLock:A_KEY|repaired]').get('A_KEY|repaired')).toEqual({ value: 'FAKE-vault' })
  })
})
