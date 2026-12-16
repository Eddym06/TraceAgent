import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OBSCURA_RELEASE, ensureObscura, executableName, versionDir } from '../src/install.ts'
import type { ReleaseSpec } from '../src/install.ts'

let work: string
let server: Server | undefined
let hits: string[]

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'obscura-install-'))
  hits = []
})
afterEach(async () => {
  const open = server
  if (open !== undefined) await new Promise<void>((resolve) => { open.close(() => { resolve() }) })
  server = undefined
  await rm(work, { recursive: true, force: true })
})

/** A stored (uncompressed) zip with one file; enough for Expand-Archive. */
function zipOf(name: string, content: Buffer): Buffer {
  const nameBuf = Buffer.from(name)
  const crc = crc32(content)
  const local = Buffer.alloc(30)
  // DOS date 1980-01-01 (0x0021); an all-zero date is not a valid DOS date.
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0x0021, 12); local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(content.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(nameBuf.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0021, 14); central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(content.length, 20); central.writeUInt32LE(content.length, 24)
  central.writeUInt16LE(nameBuf.length, 28)
  const localPart = Buffer.concat([local, nameBuf, content])
  const centralPart = Buffer.concat([central, nameBuf])
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10)
  end.writeUInt32LE(centralPart.length, 12); end.writeUInt32LE(localPart.length, 16)
  return Buffer.concat([localPart, centralPart, end])
}

async function archive(content: string): Promise<{ bytes: Buffer; name: string; kind: 'zip' | 'tar.gz' }> {
  const exe = executableName()
  if (process.platform === 'win32') return { bytes: zipOf(`bin/${exe}`, Buffer.from(content)), name: 'fake.zip', kind: 'zip' }
  const src = join(work, 'src')
  await mkdir(src, { recursive: true })
  await writeFile(join(src, exe), content)
  const out = join(work, 'fake.tar.gz')
  spawnSync('tar', ['-czf', out, '-C', src, exe])
  const { readFile } = await import('node:fs/promises')
  return { bytes: await readFile(out), name: 'fake.tar.gz', kind: 'tar.gz' }
}

async function serve(bytes: Buffer, name: string): Promise<string> {
  server = createServer((req, res) => {
    hits.push(req.url ?? '')
    if (req.url === `/${name}`) { res.writeHead(200); res.end(bytes) } else { res.writeHead(404); res.end() }
  })
  await new Promise<void>((resolve) => { server?.listen(0, '127.0.0.1', () => { resolve() }) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

function release(baseUrl: string, name: string, kind: 'zip' | 'tar.gz', sha256: string): ReleaseSpec {
  return { version: '9.9.9', baseUrl, assets: { 'test-key': { name, sha256, kind } } }
}

describe('ensureObscura', () => {
  it('downloads, verifies, extracts, and then reuses the installed binary without another download', async () => {
    const { bytes, name, kind } = await archive('fake-binary')
    const base = await serve(bytes, name)
    const spec = release(base, name, kind, createHash('sha256').update(bytes).digest('hex'))
    const stages: string[] = []
    const first = await ensureObscura({ home: work, release: spec, key: 'test-key', onProgress: (stage) => { stages.push(stage) } })
    expect(first.source).toBe('downloaded')
    expect(stages).toEqual(['downloading', 'verifying', 'extracting'])
    expect(first.path.startsWith(versionDir(work, '9.9.9'))).toBe(true)
    expect(existsSync(first.path)).toBe(true)
    const second = await ensureObscura({ home: work, release: spec, key: 'test-key' })
    expect(second).toMatchObject({ source: 'installed', path: first.path })
    expect(hits).toHaveLength(1)
    // No scratch directories survive.
    expect((await readdir(join(work, 'bin', 'obscura'))).filter(entry => entry.includes('partial'))).toEqual([])
  })

  it('rejects a wrong SHA-256 before extracting anything', async () => {
    const { bytes, name, kind } = await archive('tampered-binary')
    const base = await serve(bytes, name)
    const spec = release(base, name, kind, createHash('sha256').update('something else').digest('hex'))
    await expect(ensureObscura({ home: work, release: spec, key: 'test-key', onProgress: (stage) => { expect(stage).not.toBe('extracting') } }))
      .rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR', message: expect.stringContaining('SHA-256') as string })
    expect(existsSync(versionDir(work, '9.9.9'))).toBe(false)
    expect(await readdir(join(work, 'bin', 'obscura'))).toEqual([])
  })

  it('fails clearly on an HTTP error and on a machine with no pinned build', async () => {
    const { bytes, name, kind } = await archive('x')
    const base = await serve(bytes, name)
    await expect(ensureObscura({ home: work, release: release(base, 'missing.zip', kind, 'ab'), key: 'test-key' }))
      .rejects.toMatchObject({ message: expect.stringContaining('HTTP 404') as string })
    await expect(ensureObscura({ home: work, release: release(base, name, kind, 'ab'), key: 'plan9-mips' }))
      .rejects.toMatchObject({ message: expect.stringContaining('no pinned Obscura build for plan9-mips') as string })
  })

  it('prefers a configured path and never downloads when told not to', async () => {
    const own = join(work, 'my-obscura')
    await writeFile(own, 'x')
    expect(await ensureObscura({ home: work, configuredPath: own })).toMatchObject({ source: 'configured', path: own })
    await expect(ensureObscura({ home: work, configuredPath: join(work, 'nope') })).rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR' })
    await expect(ensureObscura({ home: work, noDownload: true })).rejects.toMatchObject({ message: expect.stringContaining('disabled') as string })
  })

  it('pins the release digests published for v0.2.4', () => {
    expect(OBSCURA_RELEASE.version).toBe('0.2.4')
    expect(OBSCURA_RELEASE.baseUrl).toBe('https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.4')
    expect(OBSCURA_RELEASE.assets['win32-x64']?.sha256).toBe('8e5428bf8c101f1439c53a9dcb52d7d09bb22599206b49f6420028d93d01189b')
    for (const asset of Object.values(OBSCURA_RELEASE.assets)) expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
  })
})
