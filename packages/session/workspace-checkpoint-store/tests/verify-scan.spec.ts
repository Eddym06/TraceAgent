import { lstat, mkdtemp, mkdir, readFile, readdir, readlink, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { CheckpointInstabilityError } from '../src/types.ts'
import { captureRoot, captureVerifiedRoot, inspectRoot, verifyScan, type CapturedRoot, type CaptureFileSystem } from '../src/capture.ts'

vi.setConfig({ testTimeout: 30_000 })

const temporaryPaths: string[] = []
const LONG_AGO = new Date('2001-01-01T00:00:00Z')

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function ageDirectories(root: string): Promise<void> {
  for (const dir of ['', 'sub']) await utimes(join(root, dir), LONG_AGO, LONG_AGO)
}

/** A workspace of `a.txt`, `sub/b.txt`, an ignored `.git` and `node_modules`; `settled` ages every directory out of the racy window. */
async function workspace(settled: boolean): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ta-verify-scan-'))
  temporaryPaths.push(root)
  await mkdir(join(root, 'sub'))
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'a.txt'), 'alpha')
  await writeFile(join(root, 'sub', 'b.txt'), 'bravo')
  if (settled) await ageDirectories(root)
  return root
}

it.each([true, false])('accepts an untouched tree (settled directories: %s)', async (settled) => {
  const root = await workspace(settled)
  const scanned = await captureRoot(root)
  expect(await verifyScan(scanned, false)).toBe(true)
  expect(scanned.dirStamps?.has('')).toBe(true)
  expect(scanned.dirStamps?.has('sub')).toBe(true)
})

it('rejects a file edited after it was listed, even when its size is unchanged', async () => {
  const root = await workspace(true)
  const scanned = await captureRoot(root)
  await writeFile(join(root, 'sub', 'b.txt'), 'BRAVO')
  await utimes(join(root, 'sub', 'b.txt'), new Date(), new Date())
  expect(await verifyScan(scanned, false)).toBe(false)
})

it('rejects an edit that restores the modification time, because read files are hashed again', async () => {
  const root = await workspace(true)
  const scanned = await captureRoot(root)
  const before = await stat(join(root, 'a.txt'))
  await writeFile(join(root, 'a.txt'), 'ALPHA')
  await utimes(join(root, 'a.txt'), before.atime, before.mtime)
  expect(await verifyScan(scanned, false)).toBe(false)
})

it('rejects an added entry through the directory modification time', async () => {
  const root = await workspace(true)
  const scanned = await captureRoot(root)
  await writeFile(join(root, 'sub', 'new.txt'), 'x')
  expect(await verifyScan(scanned, false)).toBe(false)
})

it('rejects a removed entry through the directory modification time', async () => {
  const root = await workspace(true)
  const scanned = await captureRoot(root)
  await rm(join(root, 'a.txt'))
  expect(await verifyScan(scanned, false)).toBe(false)
})

it('lists a recently modified directory, so an added entry is caught even if the stamp is restored', async () => {
  const root = await workspace(false)
  const scanned = await captureRoot(root)
  const stamp = (await stat(join(root, 'sub'))).mtime
  await writeFile(join(root, 'sub', 'new.txt'), 'x')
  await utimes(join(root, 'sub'), stamp, stamp)
  expect(await verifyScan(scanned, false)).toBe(false)
})

it('skips ignored names when comparing a listing and honours the node_modules opt-in', async () => {
  const root = await workspace(false)
  await writeFile(join(root, 'node_modules', 'm.js'), 'm')
  const included = await captureRoot(root, true)
  expect(await verifyScan(included, true)).toBe(true)
  const excluded = await captureRoot(root, false)
  expect(await verifyScan(excluded, false)).toBe(true)
})

it('rejects a directory replaced by a file', async () => {
  const root = await workspace(true)
  const scanned = await captureRoot(root)
  await rm(join(root, 'sub'), { recursive: true })
  await writeFile(join(root, 'sub'), 'now a file')
  expect(await verifyScan(scanned, false)).toBe(false)
})

function entry(path: string, kind: 'symlink' | 'dir' | 'file', extra: object = {}): CapturedRoot['manifest']['entries'][number] {
  return { path, kind, executable: false, readonly: false, ...extra }
}

function fakeScan(entries: CapturedRoot['manifest']['entries']): CapturedRoot {
  return {
    manifest: { root: '/r', entries, generation: 'g' },
    blobs: new Map(),
    dirStamps: new Map([['', 1]]),
    startedAt: 1e12,
  }
}

function fakeFs(over: { link?: boolean; dir?: boolean; mode?: number; target?: string }): CaptureFileSystem {
  return {
    async readdir() { return [] },
    async lstat(path) {
      const isRoot = path.replace(/\\/g, '/') === '/r'
      return {
        mode: over.mode ?? 0o100644, size: 0, mtimeMs: 1,
        isSymbolicLink: () => !isRoot && over.link === true,
        isDirectory: () => isRoot || over.dir === true,
        isFile: () => false,
      }
    },
    async readFile() { return Buffer.alloc(0) },
    async readlink() { return over.target ?? 't' },
  }
}

it('compares a symlink target and its link type', async () => {
  const scan = fakeScan([entry('l', 'symlink', { target: 't' })])
  expect(await verifyScan(scan, false, fakeFs({ link: true }))).toBe(true)
  expect(await verifyScan(scan, false, fakeFs({ link: true, target: 'other' }))).toBe(false)
  expect(await verifyScan(scan, false, fakeFs({ link: false }))).toBe(false)
})

it('compares a directory entry by type and permission bits', async () => {
  const scan = fakeScan([entry('d', 'dir')])
  expect(await verifyScan(scan, false, fakeFs({ dir: true }))).toBe(true)
  expect(await verifyScan(scan, false, fakeFs({ dir: false }))).toBe(false)
  expect(await verifyScan(scan, false, fakeFs({ dir: true, link: true }))).toBe(false)
  expect(await verifyScan(scan, false, fakeFs({ dir: true, mode: 0o40755 }))).toBe(false)
})

it('rejects a recorded file that is no longer a regular file', async () => {
  const scan = fakeScan([entry('f', 'file', { hash: 'h', size: 0, mtimeMs: 1 })])
  expect(await verifyScan(scan, false, fakeFs({}))).toBe(false)
})

it('verifies a real capture listing each directory once, not twice', async () => {
  const root = await workspace(true)
  let listings = 0
  const fs: CaptureFileSystem = {
    async readdir(path, options) {
      listings += 1
      return await readdir(path, options)
    },
    lstat,
    readFile,
    readlink,
  }
  const captured = await captureVerifiedRoot(root, false, undefined, undefined, undefined, fs)
  expect(captured.manifest.entries.map(item => item.path)).toEqual(['a.txt', 'sub', 'sub/b.txt'])
  expect(listings).toBe(2)
})

it('retries when verification fails and then reports instability', async () => {
  let scans = 0
  const scan = async (): Promise<CapturedRoot> => {
    scans += 1
    return fakeScan([entry('d', 'dir')])
  }
  await expect(captureVerifiedRoot('/r', false, scan, undefined, undefined, fakeFs({ dir: false }))).rejects.toBeInstanceOf(CheckpointInstabilityError)
  expect(scans).toBe(3)
})

it('lets an unexpected filesystem error through instead of reporting a change', async () => {
  const scan = fakeScan([entry('d', 'dir')])
  const failing = (error: unknown): CaptureFileSystem => ({
    ...fakeFs({ dir: true }),
    async lstat(path) {
      if (path.replace(/\\/g, '/') === '/r') return await fakeFs({ dir: true }).lstat(path)
      throw error
    },
  })
  await expect(verifyScan(scan, false, failing(Object.assign(new Error('denied'), { code: 'EACCES' })))).rejects.toThrow('denied')
  await expect(verifyScan(scan, false, failing(new Error('odd')))).rejects.toThrow('odd')
})

it('hashes a tree without keeping bytes, matching the generation of a full scan', async () => {
  const root = await workspace(true)
  const full = await captureRoot(root)
  const previous = { id: 'p', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false, roots: [full.manifest] }
  expect((await inspectRoot(root)).generation).toBe(full.manifest.generation)
  expect((await inspectRoot(root, false, undefined, previous)).generation).toBe(full.manifest.generation)
})
