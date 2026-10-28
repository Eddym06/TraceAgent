import { chmod, lstat, mkdtemp, mkdir, readFile, readlink, readdir, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { applyManifest, cleanupRestoreTemps, compareRoots, mapDestinations, type RestoreFileOperations } from '../src/restore.ts'
import type { CheckpointManifest } from '../src/types.ts'

const temporaryPaths: string[] = []
afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('can roll back a partially applied tree using the journal snapshot', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  await writeFile(join(root, 'old.txt'), 'old')
  const oldBlob = Buffer.from('old')
  const newBlob = Buffer.from('new')
  const oldHash = createHash('sha256').update(oldBlob).digest('hex')
  const newHash = createHash('sha256').update(newBlob).digest('hex')
  const base: CheckpointManifest = {
    id: 'base', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'base', entries: [{ path: 'old.txt', kind: 'file', hash: oldHash, size: 3, executable: false, readonly: false }] }],
  }
  const next: CheckpointManifest = {
    id: 'next', branchId: 'b', sessionId: 's', capturedAt: 2, captureNodeModules: false,
    roots: [{ root, generation: 'next', entries: [{ path: 'new.txt', kind: 'file', hash: newHash, size: 3, executable: false, readonly: false }] }],
  }
  await expect(applyManifest(next, { [root]: root }, async (hash) => {
    if (hash === newHash) throw new Error('simulated disk failure')
    return newBlob
  }, base)).rejects.toThrow('simulated disk failure')
  await applyManifest(base, { [root]: root }, async hash => hash === oldHash ? oldBlob : newBlob, next)
  expect(await readFile(join(root, 'old.txt'), 'utf8')).toBe('old')
})

it('creates directories, writes files, and records symlinks in a mapped destination', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-map-'))
  temporaryPaths.push(parent)
  const logicalRoot = join(parent, 'logical')
  const physicalRoot = join(parent, 'physical')
  await mkdir(physicalRoot)
  const bytes = Buffer.from('restored')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const manifest: CheckpointManifest = {
    id: 'tree', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root: logicalRoot, generation: 'tree', entries: [
      { path: 'nested', kind: 'dir', executable: true, readonly: false },
      { path: 'readonly-dir', kind: 'dir', executable: false, readonly: true },
      { path: 'readonly-executable-dir', kind: 'dir', executable: true, readonly: true },
      { path: 'executable-dir', kind: 'dir', executable: true, readonly: false },
      { path: 'plain-dir', kind: 'dir', executable: false, readonly: false },
      { path: 'nested/file.txt', kind: 'file', hash, size: bytes.length, executable: false, readonly: true },
      { path: 'nested/executable.txt', kind: 'file', hash, size: bytes.length, executable: true, readonly: false },
      { path: 'nested/readonly-executable.txt', kind: 'file', hash, size: bytes.length, executable: true, readonly: true },
      { path: 'nested/link', kind: 'symlink', target: 'file.txt', executable: false, readonly: false },
    ] }],
  }
  const applied = await applyManifest(
    manifest, { [logicalRoot]: physicalRoot }, async () => bytes, undefined,
    async (target, path) => { await writeFile(path, target) },
  )
  expect(applied).toContain(join(physicalRoot, 'nested', 'file.txt'))
  expect(await readFile(join(physicalRoot, 'nested', 'file.txt'), 'utf8')).toBe('restored')
  expect(await readFile(join(physicalRoot, 'nested', 'executable.txt'), 'utf8')).toBe('restored')
  expect(await readFile(join(physicalRoot, 'nested', 'readonly-executable.txt'), 'utf8')).toBe('restored')
  expect(await readFile(join(physicalRoot, 'nested', 'link'), 'utf8')).toBe('file.txt')
})

it('compares expected entries, maps destination roots, and removes abandoned restore temps', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-compare-'))
  temporaryPaths.push(parent)
  const logicalRoot = join(parent, 'logical')
  const physicalRoot = join(parent, 'physical')
  await mkdir(physicalRoot)
  const expected: CheckpointManifest = {
    id: 'expected', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root: logicalRoot, generation: 'e', entries: [{ path: 'gone', kind: 'dir', executable: false, readonly: false }] }],
  }
  const found = { root: physicalRoot, generation: 'f', entries: [] }
  const conflicts = await compareRoots(
    expected, new Map([[physicalRoot, { manifest: found, blobs: new Map() }]]), { [logicalRoot]: physicalRoot },
  )
  expect(conflicts).toHaveLength(1)
  await expect(compareRoots(expected, new Map(), { [logicalRoot]: physicalRoot })).rejects.toThrow('missing current workspace root')
  expect(mapDestinations([logicalRoot], { [logicalRoot]: physicalRoot })).toEqual({ [logicalRoot]: physicalRoot })
  expect(mapDestinations([logicalRoot])).toEqual({ [logicalRoot]: logicalRoot })
  const filePath = join(physicalRoot, 'file.txt')
  await writeFile(`${filePath}.crashed.ta-restore-tmp`, 'partial')
  await writeFile(filePath, 'complete')
  await cleanupRestoreTemps({ ...expected, roots: [{ ...expected.roots[0]!, entries: [{ path: 'file.txt', kind: 'file', hash: '0'.repeat(64), size: 0, executable: false, readonly: false }] }] }, { [logicalRoot]: physicalRoot })
  expect(await readdir(physicalRoot)).toEqual(['file.txt'])
})

it('rejects a symlinked parent and safely skips excluded directories during deletion', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-link-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  const outside = join(parent, 'outside')
  await mkdir(root)
  await mkdir(outside)
  await writeFile(join(outside, 'keep'), 'keep')
  try {
    await (await import('node:fs/promises')).symlink(outside, join(root, 'link'), 'junction')
  } catch { return }
  const bad: CheckpointManifest = {
    id: 'bad', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'bad', entries: [{ path: 'link/escape', kind: 'file', hash: '0'.repeat(64), size: 0, executable: false, readonly: false }] }],
  }
  await expect(applyManifest(bad, { [root]: root }, async () => Buffer.alloc(0))).rejects.toThrow('unsafe restore parent')
  expect(await readFile(join(outside, 'keep'), 'utf8')).toBe('keep')
  const unsafeRelativePath = process.platform === 'win32' ? '\\outside\\escape' : '/outside/escape'
  const unsafePath: CheckpointManifest = { ...bad, roots: [{ root, generation: 'escape', entries: [{ path: unsafeRelativePath, kind: 'file', hash: 'd'.repeat(64), size: 0, executable: false, readonly: false }] }] }
  await expect(applyManifest(unsafePath, { [root]: root }, async () => Buffer.alloc(0))).rejects.toThrow(process.platform === 'win32' ? 'escapes root' : 'invalid restore path')
  const linkState: CheckpointManifest = { ...bad, id: 'link-state', roots: [{ root, generation: 'link', entries: [{ path: 'link', kind: 'symlink', target: outside, executable: false, readonly: false }] }] }
  const empty: CheckpointManifest = { ...bad, id: 'empty', roots: [{ root, generation: 'empty', entries: [] }] }
  await applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), linkState)
  expect(await readFile(join(outside, 'keep'), 'utf8')).toBe('keep')
})

it('rejects malformed restore paths before touching the destination', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-path-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(root)
  for (const path of ['', '.', '..', 'nested/../escape', 'nested//file']) {
    const manifest: CheckpointManifest = {
      id: 'bad-path', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
      roots: [{ root, generation: 'bad', entries: [{ path, kind: 'dir', executable: false, readonly: false }] }],
    }
    await expect(applyManifest(manifest, { [root]: root }, async () => Buffer.alloc(0))).rejects.toThrow('invalid restore path')
  }
  expect(await readdir(root)).toEqual([])
})

it('replaces an existing symlink and validates the restored blob bytes', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-symlink-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  const oldTarget = join(parent, 'old-target')
  await mkdir(root)
  await writeFile(oldTarget, 'old')
  const previous: CheckpointManifest = {
    id: 'old-link', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'old', entries: [{ path: 'link', kind: 'symlink', target: oldTarget, executable: false, readonly: false }] }],
  }
  const bytes = Buffer.from('new')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const next: CheckpointManifest = {
    id: 'next-link', branchId: 'b', sessionId: 's', capturedAt: 2, captureNodeModules: false,
    roots: [{ root, generation: 'next', entries: [
      { path: 'link', kind: 'symlink', target: 'new-target', executable: false, readonly: false },
      { path: 'file', kind: 'file', hash, size: bytes.length, executable: false, readonly: false },
    ] }],
  }
  try {
    await symlink(oldTarget, join(root, 'link'), process.platform === 'win32' ? 'junction' : undefined)
  } catch { /* Some Windows configurations do not allow creating links for tests. */ }
  await applyManifest(previous, { [root]: root }, async () => bytes, undefined, async (target, path) => { await writeFile(path, target) })
  await applyManifest(next, { [root]: root }, async () => bytes, previous, async (target, path) => { await writeFile(path, target) })
  expect(await readFile(join(root, 'link'), 'utf8')).toBe('new-target')
  const invalidHash: CheckpointManifest = { ...next, roots: [{ ...next.roots[0]!, entries: [{ ...next.roots[0]!.entries[1]!, hash: '0'.repeat(64) }] }] }
  await expect(applyManifest(invalidHash, { [root]: root }, async () => bytes)).rejects.toThrow('failed hash validation')
})

it('calls the host symlink implementation when a symlink is restored', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-host-link-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(root)
  const manifest: CheckpointManifest = {
    id: 'host-link', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'host-link', entries: [{ path: 'link', kind: 'symlink', target: 'target', executable: false, readonly: false }] }],
  }
  try {
    await applyManifest(manifest, { [root]: root }, async () => Buffer.alloc(0))
    expect((await lstat(join(root, 'link'))).isSymbolicLink()).toBe(true)
  } catch (error) {
    if (process.platform !== 'win32') throw error
    expect((error as NodeJS.ErrnoException).code).toMatch(/^(EPERM|EACCES|UNKNOWN)$/)
  }
})

it('covers restore cleanup and filesystem error paths without relying on host permissions', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-fs-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(root)
  await mkdir(join(root, 'existing'))
  await writeFile(join(root, 'old'), 'old')
  const files: RestoreFileOperations = {
    chmod, lstat, mkdir, readdir, rename, rm, rmdir, symlink, writeFile,
  }
  const prior: CheckpointManifest = {
    id: 'prior', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'prior', entries: [
      { path: 'old', kind: 'file', hash: 'a'.repeat(64), size: 3, executable: false, readonly: false },
      { path: 'existing', kind: 'dir', executable: false, readonly: false },
    ] }],
  }
  const empty: CheckpointManifest = { ...prior, id: 'empty', roots: [{ root, generation: 'empty', entries: [] }] }
  await applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), prior, undefined, {
    ...files,
    chmod: async (path, mode) => {
      if (path.endsWith(join(root, 'old'))) throw Object.assign(new Error('read-only'), { code: 'EPERM' })
      await chmod(path, mode)
    },
    rmdir: async (path) => {
      if (path.endsWith('existing')) throw Object.assign(new Error('still not empty'), { code: 'ENOTEMPTY' })
      await rmdir(path)
    },
  })
  const brokenLstat: RestoreFileOperations = {
    ...files,
    lstat: async (path) => {
      if (path.endsWith(join(root, 'old'))) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      return await lstat(path)
    },
  }
  await expect(applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), prior, undefined, brokenLstat)).rejects.toThrow('permission denied')
  await expect(applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), prior, undefined, {
    ...files,
    rmdir: async () => { throw Object.assign(new Error('unexpected rmdir failure'), { code: 'EACCES' }) },
  })).rejects.toThrow('unexpected rmdir failure')
  const badCleanup: RestoreFileOperations = { ...files, readdir: async () => { throw Object.assign(new Error('cannot list'), { code: 'EACCES' }) } }
  await expect(cleanupRestoreTemps(prior, { [root]: root }, badCleanup)).rejects.toThrow('cannot list')
  const safe = await mkdtemp(join(parent, 'safe-'))
  const mapped = mapDestinations([root], { [root]: safe })
  await expect(compareRoots(prior, new Map([[safe, { manifest: { root: safe, generation: 'empty', entries: [] }, blobs: new Map() }]]), {})).rejects.toThrow('missing current workspace root')
  await compareRoots(prior, new Map([[root, { manifest: { root, generation: 'prior', entries: prior.roots[0]!.entries }, blobs: new Map() }]]), {})
  expect(mapped[root]).toBe(safe)
  const parentValid: CheckpointManifest = { ...empty, roots: [{ root, generation: 'valid-parent', entries: [{ path: 'existing/child', kind: 'dir', executable: false, readonly: false }] }] }
  await applyManifest(parentValid, {}, async () => Buffer.alloc(0))
})

it('restores a symlink named node_modules without writing through either target', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-excluded-link-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  const target = join(parent, 'target')
  const nextTarget = join(parent, 'next-target')
  await mkdir(root)
  await writeFile(target, 'keep')
  await writeFile(nextTarget, 'also keep')
  const linkPath = join(root, 'node_modules')
  try {
    await symlink(target, linkPath)
  } catch { return }
  const manifest: CheckpointManifest = {
    id: 'excluded-link', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'excluded-link', entries: [{ path: 'node_modules', kind: 'symlink', target: nextTarget, executable: false, readonly: false }] }],
  }
  const applied = await applyManifest(manifest, { [root]: root }, async () => Buffer.alloc(0))
  expect(applied).toContain(linkPath)
  expect((await lstat(linkPath)).isSymbolicLink()).toBe(true)
  expect(await readlink(linkPath)).toBe(nextTarget)
  expect(await readFile(target, 'utf8')).toBe('keep')
  expect(await readFile(nextTarget, 'utf8')).toBe('also keep')
})

it('does not restore or remove VCS metadata paths', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-vcs-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(root)
  const entries = ['.git/config', '.hg/config', '.svn/config'].map(path => ({
    path, kind: 'file' as const, hash: 'a'.repeat(64), size: 0, executable: false, readonly: false,
  }))
  const prior: CheckpointManifest = {
    id: 'vcs-paths', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'vcs', entries }],
  }
  await expect(applyManifest(prior, { [root]: root }, async () => Buffer.alloc(0))).resolves.toEqual([])
  const empty: CheckpointManifest = { ...prior, id: 'empty-vcs', roots: [{ root, generation: 'empty', entries: [] }] }
  await expect(applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), prior)).resolves.toEqual([])
  expect(await readdir(root)).toEqual([])
})

it('rejects content that appears between symlink removal and atomic installation', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-link-race-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(root)
  await writeFile(join(root, 'link'), 'unmanaged')
  const manifest: CheckpointManifest = {
    id: 'link-race', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'link-race', entries: [{ path: 'link', kind: 'symlink', target: 'target', executable: false, readonly: false }] }],
  }
  let checks = 0
  const files: RestoreFileOperations = {
    chmod, mkdir, readdir, rename, rm, rmdir, symlink, writeFile,
    lstat: async (path) => {
      if (path === join(root, 'link') && checks++ === 0) throw Object.assign(new Error('vanished'), { code: 'ENOENT' })
      return await lstat(path)
    },
  }
  await expect(applyManifest(
    manifest, { [root]: root }, async () => Buffer.alloc(0), undefined,
    async (_target, path) => { await writeFile(path, 'link') }, files,
  )).rejects.toThrow('cannot replace unmanaged content')
  expect(await readFile(join(root, 'link'), 'utf8')).toBe('unmanaged')
})

it('removes deleted managed directories while keeping excluded subtrees and validates parent paths', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-restore-delete-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'root')
  await mkdir(join(root, 'old', 'nested'), { recursive: true })
  await mkdir(join(root, 'old', 'node_modules', 'pkg'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(root, 'old', 'nested', 'file'), 'remove')
  await writeFile(join(root, 'old', 'node_modules', 'pkg', 'keep'), 'nested keep')
  await writeFile(join(root, 'node_modules', 'pkg', 'keep'), 'keep')
  const previous: CheckpointManifest = {
    id: 'previous', branchId: 'b', sessionId: 's', capturedAt: 1, captureNodeModules: false,
    roots: [{ root, generation: 'p', entries: [
      { path: 'old', kind: 'dir', executable: false, readonly: false },
      { path: 'old/nested', kind: 'dir', executable: false, readonly: false },
      { path: 'old/nested/file', kind: 'file', hash: 'a'.repeat(64), size: 6, executable: false, readonly: false },
      { path: 'missing-file', kind: 'file', hash: 'c'.repeat(64), size: 0, executable: false, readonly: false },
      { path: 'node_modules', kind: 'dir', executable: false, readonly: false },
      { path: 'node_modules/pkg', kind: 'dir', executable: false, readonly: false },
      { path: 'node_modules/pkg/keep', kind: 'file', hash: 'b'.repeat(64), size: 4, executable: false, readonly: false },
    ] }],
  }
  const empty: CheckpointManifest = { ...previous, id: 'empty', roots: [{ ...previous.roots[0]!, generation: 'empty', entries: [] }] }
  const removed = await applyManifest(empty, { [root]: root }, async () => Buffer.alloc(0), previous)
  expect(removed).toContain(join(root, 'old', 'nested', 'file'))
  expect(await readFile(join(root, 'old', 'node_modules', 'pkg', 'keep'), 'utf8')).toBe('nested keep')
  expect(await readFile(join(root, 'node_modules', 'pkg', 'keep'), 'utf8')).toBe('keep')
  const unsafe: CheckpointManifest = { ...empty, roots: [{ root, generation: 'unsafe', entries: [{ path: 'escape/file', kind: 'file', hash: 'c'.repeat(64), size: 0, executable: false, readonly: false }] }] }
  await writeFile(join(root, 'escape'), 'not a directory')
  await expect(applyManifest(unsafe, { [root]: root }, async () => Buffer.alloc(0))).rejects.toThrow('unsafe restore parent')
  const excludedSymlink: CheckpointManifest = { ...empty, roots: [{ root, generation: 'excluded', entries: [{ path: 'node_modules', kind: 'symlink', target: 'target', executable: false, readonly: false }] }] }
  await expect(applyManifest(excludedSymlink, { [root]: root }, async () => Buffer.alloc(0))).rejects.toThrow('cannot replace unmanaged content with a symlink')
  expect(await readFile(join(root, 'node_modules', 'pkg', 'keep'), 'utf8')).toBe('keep')
  await cleanupRestoreTemps({ ...unsafe, roots: [{ ...unsafe.roots[0]!, root: join(parent, 'missing') }] }, {})
  const cleanupRoot = join(parent, 'cleanup')
  await mkdir(cleanupRoot)
  await mkdir(join(cleanupRoot, 'directory'))
  await writeFile(join(cleanupRoot, 'blocked'), 'file')
  const cleanupManifest: CheckpointManifest = { ...empty, roots: [{ root: cleanupRoot, generation: 'cleanup', entries: [
    { path: 'directory', kind: 'dir', executable: false, readonly: false },
    { path: 'blocked/child', kind: 'file', hash: 'd'.repeat(64), size: 0, executable: false, readonly: false },
  ] }] }
  await expect(cleanupRestoreTemps(cleanupManifest, { [cleanupRoot]: cleanupRoot })).rejects.toThrow()
})
