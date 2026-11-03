import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { canonicalRoot, captureRoot, captureVerifiedRoot, entriesByPath, type CaptureFileSystem } from '../src/capture.ts'
import { CheckpointInstabilityError } from '../src/types.ts'

const temporaryPaths: string[] = []
async function fixture(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-checkpoint-capture-')))
  temporaryPaths.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('captures files and empty directories but skips VCS metadata and node_modules', async () => {
  const root = await fixture()
  await mkdir(join(root, 'empty'))
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(root, 'a.txt'), 'hello')
  await writeFile(join(root, '.git', 'config'), 'ignored')
  await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'ignored')
  const captured = await captureRoot(root)
  expect(captured.manifest.entries.map(entry => entry.path)).toEqual(['a.txt', 'empty'])
  expect([...captured.blobs.values()].map(bytes => bytes.toString())).toEqual(['hello'])
})

it('captures a regular file named node_modules because only dependency directories are excluded', async () => {
  const root = await fixture()
  await writeFile(join(root, 'node_modules'), 'ordinary source file')
  const captured = await captureRoot(root)
  expect(captured.manifest.entries).toContainEqual(expect.objectContaining({
    path: 'node_modules', kind: 'file', size: Buffer.byteLength('ordinary source file'),
  }))
})

it('records symlink targets without following them and supports opt-in dependency capture', async () => {
  const root = await fixture()
  const fs: CaptureFileSystem = {
    readdir: async path => path.endsWith('node_modules') ? [] : [{ name: 'link.txt' }, { name: 'node_modules' }],
    lstat: async path => ({
      mode: path.endsWith('link.txt') ? 0o120777 : 0o40755,
      size: 7,
      mtimeMs: 1,
      isSymbolicLink: () => path.endsWith('link.txt'),
      isDirectory: () => path.endsWith('node_modules'),
      isFile: () => false,
    }),
    readFile: async () => Buffer.from('package'),
    readlink: async () => 'target.txt',
  }
  const captured = await captureRoot(root, true, fs)
  expect(captured.manifest.entries.find(entry => entry.path === 'link.txt')).toMatchObject({ kind: 'symlink', target: 'target.txt' })
  expect(captured.manifest.entries.map(entry => entry.path)).toContain('node_modules')
  expect(captured.manifest.entries.map(entry => entry.path)).not.toContain('node_modules/pkg.txt')
})

it('fails on unsupported special filesystem entries', async () => {
  const root = await fixture()
  const fs: CaptureFileSystem = {
    readdir: async () => [{ name: 'pipe' }],
    lstat: async () => ({
      mode: 0o010644, size: 0, mtimeMs: 0,
      isSymbolicLink: () => false, isDirectory: () => false, isFile: () => false,
    }),
    readFile: async () => Buffer.alloc(0),
    readlink: async () => '',
  }
  await expect(captureRoot(root, false, fs)).rejects.toThrow('unsupported workspace entry')
})

it('reuses unchanged file hashes and verifies only files read in this capture', async () => {
  const root = await fixture()
  const files = new Map([
    ['a.txt', { bytes: Buffer.from('alpha'), mtimeMs: 10 }],
    ['b.txt', { bytes: Buffer.from('bravo'), mtimeMs: 10 }],
  ])
  let reads = 0
  const fs: CaptureFileSystem = {
    async readdir(path) {
      return path === root ? [...files.keys(), 'nested'].map(name => ({ name })) : []
    },
    async lstat(path) {
      if (path === join(root, 'nested') || path === root) {
        return {
          mode: 0o40755, size: 0, mtimeMs: 10,
          isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false,
        }
      }
      const item = files.get(path.slice(root.length + 1))
      if (item === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return {
        mode: 0o100644, size: item.bytes.byteLength, mtimeMs: item.mtimeMs,
        isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true,
      }
    },
    async readFile(path) {
      reads += 1
      const item = files.get(path.slice(root.length + 1))
      if (item === undefined) throw new Error('missing')
      return Buffer.from(item.bytes)
    },
    async readlink() { throw new Error('unexpected symlink') },
  }
  const first = await captureVerifiedRoot(root, false, undefined, undefined, undefined, fs)
  expect(reads).toBe(4)
  reads = 0
  const unchanged = await captureVerifiedRoot(root, false, undefined, undefined, {
    id: 'previous', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false, roots: [first.manifest],
  }, fs)
  expect(reads).toBe(0)
  expect(unchanged.blobs.size).toBe(0)
  expect(unchanged.manifest.generation).toBe(first.manifest.generation)

  files.set('b.txt', { bytes: Buffer.from('changed'), mtimeMs: 20 })
  reads = 0
  const changed = await captureVerifiedRoot(root, false, undefined, undefined, {
    id: 'previous', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false, roots: [first.manifest],
  }, fs)
  expect(reads).toBe(2)
  expect(changed.blobs.size).toBe(1)
  const changedEntry = changed.manifest.entries.find(entry => entry.path === 'b.txt')
  expect(changedEntry).toMatchObject({ size: 7, mtimeMs: 20 })
  expect(typeof changedEntry?.hash).toBe('string')
})

it('requires absolute non-overlapping roots and validates manifest paths', async () => {
  const root = await fixture()
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
  await mkdir(join(root, '.git'))
  await expect(canonicalRoot('relative', join(root, 'store'))).rejects.toThrow('must be absolute')
  await expect(canonicalRoot(root, join(root, 'nested-store'))).rejects.toThrow('must be separate')
  await expect(canonicalRoot(join(root, 'node_modules', 'pkg'), join(root, 'store'))).rejects.toThrow('explicit capture opt-in')
  expect(await canonicalRoot(join(root, 'node_modules', 'pkg'), join(root, 'store'), true)).toBe(join(root, 'node_modules', 'pkg'))
  await expect(canonicalRoot(join(root, '.git'), join(root, 'store'))).rejects.toThrow('VCS metadata')
  await expect(canonicalRoot(root, join(root, '..'))).rejects.toThrow('must be separate')
  expect(await canonicalRoot(root, join(root, '..', 'store'), false, 'linux')).toBe(root)
  expect(() => entriesByPath([{ path: '../outside', kind: 'file', hash: 'x', size: 1, executable: false, readonly: false }])).toThrow('invalid manifest path')
  expect(() => entriesByPath([{ path: 'same', kind: 'dir', executable: false, readonly: false }, { path: 'same', kind: 'dir', executable: false, readonly: false }])).toThrow('duplicate manifest path')
  expect(resolve(root)).toBe(root)
})

it('retries two unstable generations and then reports instability', async () => {
  const root = await fixture()
  let scans = 0
  const scan = async () => {
    scans += 1
    return { manifest: { root, entries: [], generation: `first-${scans}` }, blobs: new Map() }
  }
  const inspect = async () => ({ root, entries: [], generation: 'different' })
  await expect(captureVerifiedRoot(root, false, scan, inspect)).rejects.toBeInstanceOf(CheckpointInstabilityError)
  expect(scans).toBe(3)
})

it('retries a disappearing entry and accepts a later stable scan', async () => {
  const root = await fixture()
  let scans = 0
  const scan = async () => {
    scans += 1
    if (scans === 1) throw Object.assign(new Error('disappeared'), { code: 'ENOENT' })
    return { manifest: { root, entries: [], generation: 'stable' }, blobs: new Map<string, Buffer>() }
  }
  const inspect = async () => ({ root, entries: [], generation: 'stable' })
  const captured = await captureVerifiedRoot(root, false, scan, inspect)
  expect(captured.manifest.generation).toBe('stable')
  expect(scans).toBe(2)
})

it('does not retry non-instability capture errors', async () => {
  const root = await fixture()
  let scans = 0
  await expect(captureVerifiedRoot(root, false, async () => {
    scans += 1
    throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
  })).rejects.toThrow('permission denied')
  expect(scans).toBe(1)
  await expect(captureVerifiedRoot(root, false, async () => { throw new Error('unknown error') })).rejects.toThrow('unknown error')
})
