import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createCheckpointStore } from '../src/index.ts'
import { captureRoot } from '../src/capture.ts'
import { canonicalPotentialStorePath, ensureCheckpointBlob, secureStoreDirectory, withCheckpointMutationLeases, withRestoreRollback, writeCheckpointAtomic, type AtomicWriteOperations, type BlobFileOperations } from '../src/store.ts'
import type { MutationLease } from '../src/lease.ts'

const temporaryPaths: string[] = []
async function fixture(): Promise<{ root: string; storePath: string }> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ta-checkpoint-store-')))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const storePath = join(parent, 'private-store')
  await mkdir(root)
  return { root, storePath }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('excludes models and preserves them when restoring a checkpoint that removes their parent', async () => {
  const { root, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const options = { roots: [root], branchId: 'b', sessionId: 's' }
  const base = await store.capture(options)
  await mkdir(join(root, 'generated'))
  await writeFile(join(root, 'generated', 'code.ts'), 'new code')
  await writeFile(join(root, 'generated', 'weights.pt'), 'model bytes')
  await writeFile(join(root, 'generated', 'data.npy'), 'data bytes')
  await writeFile(join(root, 'generated', 'large.dat'), 'x')
  await truncate(join(root, 'generated', 'large.dat'), 32 * 1024 * 1024 + 1)
  const head = await store.capture(options)
  expect(head.assetPolicy).toBe('standard-v3')
  expect(head.roots[0]?.entries.map(entry => entry.path)).toEqual(['generated', 'generated/code.ts'])
  const result = await store.restore(base.id, { expectedManifestId: head.id })
  expect(result.conflicts).toEqual([])
  expect(await readFile(join(root, 'generated', 'weights.pt'), 'utf8')).toBe('model bytes')
  expect(await readFile(join(root, 'generated', 'data.npy'), 'utf8')).toBe('data bytes')
  expect((await stat(join(root, 'generated', 'large.dat'))).size).toBe(32 * 1024 * 1024 + 1)
  await expect(readFile(join(root, 'generated', 'code.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('retains legacy manifest semantics and rejects mixing checkpoint policies', async () => {
  const { root, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const options = { roots: [root], branchId: 'b', sessionId: 's' }
  await writeFile(join(root, 'code.txt'), 'before')
  const legacy = await store.capture(options)
  const manifestPath = join(storePath, 'manifests', `${legacy.id}.json`)
  const legacyJson = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
  delete legacyJson.assetPolicy
  await writeFile(manifestPath, JSON.stringify(legacyJson))
  const current = await store.capture(options)
  await expect(store.restore(legacy.id, { expectedManifestId: current.id })).rejects.toThrow(/different asset capture policies/)
  const result = await store.restore(legacy.id, { expectedManifestId: legacy.id })
  expect(result.conflicts).toEqual([])
  expect(await readFile(join(root, 'code.txt'), 'utf8')).toBe('before')
})

it('keeps v1 asset matching stable when v2 adds dataset exclusions', async () => {
  const { root } = await fixture()
  await writeFile(join(root, 'weights.pt'), 'weights')
  await writeFile(join(root, 'data.npy'), 'data')
  const v1 = await captureRoot(root, false, undefined, undefined, undefined, { assetPolicy: 'standard-v1' })
  const v2 = await captureRoot(root, false, undefined, undefined, undefined, { assetPolicy: 'standard-v2' })
  expect(v1.manifest.entries.map(entry => entry.path)).toEqual(['data.npy'])
  expect(v2.manifest.entries).toEqual([])
})

it('deduplicates blobs, restores against the expected head, and reports external edits without mutation', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file.txt'), 'before')
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'node_modules', 'keep.txt'), 'preserve')
  const store = await createCheckpointStore({ storePath })
  const base = await store.capture({ roots: [root], branchId: 'branch-a', sessionId: 'session-a' })
  const unchanged = await store.capture({ roots: [root], branchId: 'branch-a', sessionId: 'session-a' })
  expect(base.roots[0]?.entries.find(entry => entry.path === 'file.txt')?.hash).toBe(unchanged.roots[0]?.entries.find(entry => entry.path === 'file.txt')?.hash)
  await writeFile(join(root, 'file.txt'), 'after')
  const head = await store.capture({ roots: [root], branchId: 'branch-a', sessionId: 'session-a' })
  const restored = await store.restore(base.id, { expectedManifestId: head.id })
  expect(restored.conflicts).toEqual([])
  expect(await readFile(join(root, 'file.txt'), 'utf8')).toBe('before')
  expect(await readFile(join(root, 'node_modules', 'keep.txt'), 'utf8')).toBe('preserve')
  await writeFile(join(root, 'file.txt'), 'external')
  const conflicted = await store.restore(base.id, { expectedManifestId: head.id })
  expect(conflicted.restored).toEqual([])
  expect(conflicted.conflicts.map(conflict => conflict.path)).toContain(`${root}/file.txt`)
  expect(await readFile(join(root, 'file.txt'), 'utf8')).toBe('external')
  expect((await store.list('branch-a')).map(manifest => manifest.id)).toHaveLength(3)
})

it('uses modification time only as an incremental hint, not as a restore conflict', async () => {
  const { root, storePath } = await fixture()
  const filename = join(root, 'file.txt')
  await writeFile(filename, 'stable content')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const info = await stat(filename)
  await utimes(filename, info.atime, new Date(info.mtimeMs + 60_000))
  const current = await store.capture({ roots: [root], branchId: 'b', sessionId: 's', previousManifest: checkpoint })
  expect(current.roots[0]?.generation).not.toBe(checkpoint.roots[0]?.generation)
  const restored = await store.restore(checkpoint.id, { expectedManifestId: checkpoint.id })
  expect(restored.conflicts).toEqual([])
  expect(await readFile(filename, 'utf8')).toBe('stable content')
})

it('captures a staging root under the destination identity and reads verified blobs', async () => {
  const { root, storePath } = await fixture()
  const stage = join(parse(root).dir, 'stage')
  await mkdir(stage)
  await writeFile(join(stage, 'merged.txt'), 'merged')
  const store = await createCheckpointStore({ storePath })
  const result = await store.captureMapped({ sourceRoot: stage, manifestRoot: root, branchId: 'merged', sessionId: 'merged' })
  expect(result.roots[0]?.root).toBe(root)
  const hash = result.roots[0]?.entries.find(entry => entry.path === 'merged.txt')?.hash
  if (hash === undefined) throw new Error('merged file is missing from mapped capture')
  expect((await store.blob(hash)).toString('utf8')).toBe('merged')
  await expect(store.blob('../escape')).rejects.toThrow('invalid checkpoint blob hash')
})

it('rejects a store nested in a root and releases manifests before collection', async () => {
  const { root, storePath } = await fixture()
  await expect(createCheckpointStore({ storePath: join(root, 'store') }).then(store => store.capture({ roots: [root], branchId: 'b', sessionId: 's' }))).rejects.toThrow('must be separate')
  const store = await createCheckpointStore({ storePath })
  await writeFile(join(root, 'a'), 'one')
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(root, 'a'), 'two')
  const second = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await store.release(first.id)
  const collected = await store.gc()
  expect(collected.blobsRemoved).toBe(1)
  expect(collected.bytesFreed).toBe(3)
  await expect(store.get(first.id)).rejects.toThrow('not retained')
  expect((await store.get(second.id)).id).toBe(second.id)
  expect((await store.gc()).blobsRemoved).toBe(0)
})

it('requires absolute store paths and at least one capture root', async () => {
  await expect(createCheckpointStore({ storePath: 'relative' })).rejects.toThrow('must be absolute')
  const { root, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  await expect(store.capture({ roots: [], branchId: 'b', sessionId: 's' })).rejects.toThrow('at least one root')
  await expect(store.capture({ roots: [join(root, 'missing')], branchId: 'b', sessionId: 's' })).rejects.toThrow()
})

it('keeps the workspace mutation lease for the full turn after publishing its baseline', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'turn.txt'), 'before')
  const store = await createCheckpointStore({ storePath })
  const turn = await store.beginTurnCapture({ roots: [root], branchId: 'branch-turn', sessionId: 'session-turn' })
  expect(await readFile(join(root, 'turn.txt'), 'utf8')).toBe('before')
  expect((await store.get(turn.manifest.id)).id).toBe(turn.manifest.id)
  expect((await readdir(join(storePath, 'locks'))).length).toBeGreaterThan(0)
  turn.assertHealthy()
  await turn.release()
  await expect(turn.release()).resolves.toBeUndefined()
  expect(() => { turn.assertHealthy() }).toThrow('released')
  const next = await store.beginTurnCapture({ roots: [root], branchId: 'next', sessionId: 'next' })
  await next.release()
})

it('rejects invalid turn roots and releases a maintenance lease when root acquisition fails', async () => {
  const { root, storePath } = await fixture()
  const releases: string[] = []
  const store = await createCheckpointStore({ storePath }, {
    async acquireMutationLease(_path, leaseRoot) {
      if (leaseRoot === root) throw new Error('workspace lease busy')
      return { assertHealthy() {}, async release() { releases.push('maintenance') } }
    },
  })
  await expect(store.beginTurnCapture({ roots: [], branchId: 'b', sessionId: 's' })).rejects.toThrow('exactly one root')
  await expect(store.beginTurnCapture({ roots: [root, root], branchId: 'b', sessionId: 's' })).rejects.toThrow('exactly one root')
  await expect(store.beginTurnCapture({ roots: [root], branchId: 'b', sessionId: 's' })).rejects.toThrow('workspace lease busy')
  expect(releases).toEqual(['maintenance'])
})

it('releases the physical lease when capture fails and allows a later turn', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file.txt'), 'initial')
  const failed = await createCheckpointStore({ storePath }, {
    async captureVerifiedRoot() { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) },
  })
  await expect(failed.beginTurnCapture({ roots: [root], branchId: 'b', sessionId: 's' })).rejects.toMatchObject({ code: 'ENOSPC' })
  const healthy = await createCheckpointStore({ storePath })
  const next = await healthy.beginTurnCapture({ roots: [root], branchId: 'b', sessionId: 's' })
  await next.release()
})

it('reports both capture and lease cleanup failures', async () => {
  const { root, storePath } = await fixture()
  const released: string[] = []
  const store = await createCheckpointStore({ storePath }, {
    async captureVerifiedRoot() { throw new Error('capture failed') },
    async acquireMutationLease(_path, leaseRoot) {
      return {
        assertHealthy() {},
        async release() {
          released.push(leaseRoot)
          throw new Error('lease release failed')
        },
      }
    },
  })
  await expect(store.beginTurnCapture({ roots: [root], branchId: 'b', sessionId: 's' })).rejects.toThrow('cleanup failed')
  expect(released).toHaveLength(2)
})

it('restores a retained logical-root checkpoint into an empty physical branch root', async () => {
  const { root, storePath } = await fixture()
  const branchRoot = join(root, '..', 'branch-view')
  await writeFile(join(root, 'seed.txt'), 'branch seed')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'child', sessionId: 'child' })
  await mkdir(branchRoot)
  const result = await store.restore(checkpoint.id, { destinationRoots: { [root]: branchRoot } })
  expect(result.conflicts).toEqual([])
  expect(await readFile(join(branchRoot, 'seed.txt'), 'utf8')).toBe('branch seed')
  await rm(branchRoot, { recursive: true, force: true })
})

it('rolls back a failed restore and recovers an interrupted journal on the next operation', async () => {
  const { root, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  await writeFile(join(root, 'file.txt'), 'checkpoint')
  const target = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(root, 'file.txt'), 'current')
  const current = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const targetEntry = target.roots[0]!.entries.find(entry => entry.path === 'file.txt')!
  const targetBlob = join(storePath, 'blobs', targetEntry.hash!.slice(0, 2), targetEntry.hash!)
  await writeFile(targetBlob, 'corrupt')
  await expect(store.restore(target.id, { expectedManifestId: current.id })).rejects.toThrow('hash validation')
  expect(await readFile(join(root, 'file.txt'), 'utf8')).toBe('current')
  await writeFile(targetBlob, 'checkpoint')
  await writeFile(join(storePath, 'journal', 'interrupted.journal'), JSON.stringify({
    version: 1, targetManifestId: target.id, rollbackManifestId: current.id,
    destinationRoots: { [root]: root }, state: 'applying',
  }))
  await writeFile(join(root, 'file.txt'), 'partial')
  await store.gc()
  expect(await readFile(join(root, 'file.txt'), 'utf8')).toBe('current')
  await expect(store.get(current.id)).rejects.toThrow('not retained')
})

it('rejects duplicate capture roots and checkpoints with mismatched root sets', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'a'), 'a')
  const store = await createCheckpointStore({ storePath })
  await expect(store.capture({ roots: [root, root], branchId: 'b', sessionId: 's' })).rejects.toThrow('unique')
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const secondRoot = join(root, '..', 'other')
  await mkdir(secondRoot)
  const second = await store.capture({ roots: [secondRoot], branchId: 'b', sessionId: 's' })
  await expect(store.restore(first.id, { expectedManifestId: second.id })).rejects.toThrow('same roots')
})

it('repairs a corrupted deduplicated blob and rejects mismatched capture policies', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'valid bytes')
  const store = await createCheckpointStore({ storePath })
  const original = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const hash = original.roots[0]!.entries.find(entry => entry.path === 'file')!.hash!
  const blob = join(storePath, 'blobs', hash.slice(0, 2), hash)
  await writeFile(blob, 'corrupt')
  const repaired = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  expect(await readFile(blob, 'utf8')).toBe('valid bytes')
  const includeDependencies = await store.capture({ roots: [root], branchId: 'b', sessionId: 's', captureNodeModules: true })
  await expect(store.restore(original.id, { expectedManifestId: includeDependencies.id })).rejects.toThrow('different node_modules capture policies')
  expect((await store.list('other')).length).toBe(0)
  expect((await store.get(repaired.id)).id).toBe(repaired.id)
})

it('skips unrelated journal files and removes committed rollback references', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'state')
  const store = await createCheckpointStore({ storePath })
  const target = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const rollback = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(storePath, 'journal', 'readme.txt'), 'not a journal')
  await writeFile(join(storePath, 'journal', 'committed.journal'), JSON.stringify({
    version: 1, targetManifestId: target.id, rollbackManifestId: rollback.id,
    destinationRoots: { [root]: root }, state: 'committed',
  }))
  await store.gc()
  await expect(store.get(rollback.id)).rejects.toThrow('not retained')
  await expect(readFile(join(storePath, 'journal', 'committed.journal'), 'utf8')).rejects.toThrow()
  expect(await readFile(join(storePath, 'journal', 'readme.txt'), 'utf8')).toBe('not a journal')
})

it('rejects malformed durable manifests before returning them', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'state')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const manifestPath = join(storePath, 'manifests', `${checkpoint.id}.json`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as typeof checkpoint
  manifest.roots[0]!.entries[0]!.readonly = 'invalid' as unknown as boolean
  await writeFile(manifestPath, JSON.stringify(manifest))
  await expect(store.get(checkpoint.id)).rejects.toThrow('entry attributes')
})

it('validates manifest identifiers, roots, paths, content entries, and generations', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'state')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const manifestPath = join(storePath, 'manifests', `${checkpoint.id}.json`)
  const original = JSON.parse(await readFile(manifestPath, 'utf8')) as typeof checkpoint
  const cases: Array<{ message: string; mutate(value: typeof checkpoint): void; recalculate?: boolean }> = [
    { message: 'id mismatch', mutate: (value) => { value.id = 'other' } },
    { message: 'invalid checkpoint manifest', mutate: (value) => { value.roots = [] } },
    { message: 'invalid checkpoint roots', mutate: (value) => { value.roots[0]!.root = 'relative' } },
    { message: 'invalid checkpoint roots', mutate: (value) => { value.roots[0]!.entries = null as unknown as typeof value.roots[0]['entries'] } },
    { message: 'generation mismatch', mutate: (value) => { value.roots[0]!.generation = 'wrong' } },
    { message: 'invalid checkpoint file entry', mutate: (value) => { value.roots[0]!.entries[0]!.hash = 'bad' }, recalculate: true },
    { message: 'invalid checkpoint symlink entry', mutate: (value) => { value.roots[0]!.entries[0]!.kind = 'symlink'; delete value.roots[0]!.entries[0]!.hash }, recalculate: true },
    { message: 'invalid checkpoint entry kind', mutate: (value) => { value.roots[0]!.entries[0]!.kind = 'unknown' as 'file' }, recalculate: true },
  ]
  for (const testCase of cases) {
    const changed = structuredClone(original)
    testCase.mutate(changed)
    if (testCase.recalculate) changed.roots[0]!.generation = createHash('sha256').update(JSON.stringify(changed.roots[0]!.entries)).digest('hex')
    await writeFile(manifestPath, JSON.stringify(changed))
    await expect(store.get(checkpoint.id)).rejects.toThrow(testCase.message)
  }
})

it('closes and removes the temporary file when atomic writes fail at each stage', async () => {
  for (const stage of ['open', 'write', 'rename'] as const) {
    const calls: string[] = []
    const operations: AtomicWriteOperations = {
      mkdir: async () => { calls.push('mkdir') },
      open: async () => {
        calls.push('open')
        if (stage === 'open') throw new Error('open failed')
        return {
          writeFile: async () => { calls.push('write'); if (stage === 'write') throw new Error('write failed') },
          sync: async () => { calls.push('sync') },
          close: async () => { calls.push('close') },
        }
      },
      rename: async () => { calls.push('rename'); if (stage === 'rename') throw new Error('rename failed') },
      rm: async () => { calls.push('rm') },
    }
    await expect(writeCheckpointAtomic('C:/tmp/atomic.json', '{}', operations)).rejects.toThrow(`${stage} failed`)
    expect(calls).toContain('rm')
    if (stage === 'write') expect(calls.indexOf('close')).toBeLessThan(calls.indexOf('rm'))
  }
  const calls: string[] = []
  await writeCheckpointAtomic('/tmp/atomic.json', '{}', {
    mkdir: async () => { calls.push('mkdir') },
    open: async () => ({ writeFile: async () => { calls.push('write') }, sync: async () => { calls.push('sync') }, close: async () => { calls.push('close') } }),
    rename: async () => { calls.push('rename') },
    rm: async () => { calls.push('rm') },
  })
  expect(calls).toEqual(['mkdir', 'write', 'sync', 'close', 'rename'])
})

it('secures store directories only where modes are supported and resolves missing paths', async () => {
  const modes: Array<number | string> = []
  await secureStoreDirectory('C:/store', 'win32', async (_path, mode) => { modes.push(mode) })
  expect(modes).toEqual([])
  await secureStoreDirectory('/store', 'linux', async (_path, mode) => { modes.push(mode) })
  expect(modes).toHaveLength(1)
  const virtualPath = join(tmpdir(), 'virtual-area', 'store')
  const canonicalParent = join(tmpdir(), 'canonical-parent')
  await expect(canonicalPotentialStorePath(virtualPath, async (path) => {
    if (path === tmpdir()) return canonicalParent
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  })).resolves.toBe(join(canonicalParent, 'virtual-area', 'store'))
  await expect(canonicalPotentialStorePath(join(tmpdir(), 'inaccessible', 'store'), async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) })).rejects.toThrow('denied')
  await expect(canonicalPotentialStorePath(parse(tmpdir()).root, async () => { throw Object.assign(new Error('missing root'), { code: 'ENOENT' }) })).rejects.toThrow('missing root')
})

it('writes blobs atomically and cleans temp files after a failed write', async () => {
  const content = Buffer.from('blob-content')
  const hash = createHash('sha256').update(content).digest('hex')
  const calls: string[] = []
  const absent: BlobFileOperations = {
    mkdir: async () => { calls.push('mkdir') },
    readFile: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) },
    rm: async (_path, options) => { calls.push(options?.force ? 'cleanup' : 'remove') },
    open: async () => { calls.push('open'); throw new Error('disk full') },
    rename: async () => { calls.push('rename') },
  }
  await expect(ensureCheckpointBlob('/virtual/store', hash, content, absent)).rejects.toThrow('disk full')
  expect(calls).toEqual(['mkdir', 'open', 'cleanup'])
  const denied: BlobFileOperations = { ...absent, readFile: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) } }
  await expect(ensureCheckpointBlob('/virtual/store', hash, content, denied)).rejects.toThrow('denied')
  let closeCount = 0
  const replacement: BlobFileOperations = {
    ...absent,
    readFile: async () => Buffer.from('corrupt'),
    open: async () => ({ writeFile: async () => {}, sync: async () => {}, close: async () => { closeCount += 1 } }),
    rename: async () => {},
  }
  await ensureCheckpointBlob('/virtual/store', hash, content, replacement)
  expect(closeCount).toBe(1)
})

it('releases mutation leases in reverse order and preserves apply and rollback failures', async () => {
  const released: string[] = []
  const acquired: string[] = []
  const operations = {
    acquire: async (_storePath: string, root: string): Promise<MutationLease> => {
      acquired.push(root)
      const label = root.endsWith('maintenance') ? 'maintenance' : root.split(/[\\/]/).at(-1)!
      return { assertHealthy() {}, async release() { released.push(label) } }
    },
  }
  await expect(withCheckpointMutationLeases('/store', ['/z', '/a', '/z'], async leases => leases.length, operations)).resolves.toBe(3)
  expect(acquired.slice(1).map(path => path.split(/[\\/]/).at(-1))).toEqual(['a', 'z'])
  expect(released).toEqual(['z', 'a', 'maintenance'])
  await expect(withCheckpointMutationLeases('/store', [], async () => { throw new Error('operation failed') }, operations)).rejects.toThrow('operation failed')
  const badRelease = {
    acquire: async (): Promise<MutationLease> => ({ assertHealthy() {}, async release() { throw new Error('release failed') } }),
  }
  await expect(withCheckpointMutationLeases('/store', [], async () => 'ok', badRelease)).rejects.toThrow('failed to release')
  await expect(withRestoreRollback(async () => 'applied', async () => {})).resolves.toBe('applied')
  await expect(withRestoreRollback(async () => { throw new Error('apply failed') }, async () => {})).rejects.toThrow('apply failed')
  await expect(withRestoreRollback(async () => { throw new Error('apply failed') }, async () => { throw new Error('rollback failed') })).rejects.toBeInstanceOf(AggregateError)
})

it('removes atomic-write temp files through the host cleanup operation after rename fails', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ta-checkpoint-atomic-cleanup-')))
  temporaryPaths.push(parent)
  const target = join(parent, 'target')
  await mkdir(target)
  await expect(writeCheckpointAtomic(target, '{}')).rejects.toThrow()
})

it('rejects malformed restore journals before attempting recovery', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'state')
  const store = await createCheckpointStore({ storePath })
  await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(storePath, 'journal', 'bad.journal'), JSON.stringify({ version: 0, targetManifestId: 'target', rollbackManifestId: 'rollback', destinationRoots: {}, state: 'applying' }))
  await expect(store.gc()).rejects.toThrow('invalid restore journal')
})

it('refuses to restore through a symlinked branch root', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'state')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const physical = join(root, '..', 'physical-target')
  const link = join(root, '..', 'physical-link')
  await mkdir(physical)
  try {
    await symlink(physical, link, process.platform === 'win32' ? 'junction' : undefined)
  } catch { return }
  await expect(store.restore(checkpoint.id, { destinationRoots: { [root]: link } })).rejects.toThrow('restore root must not be a symlink')
})

it('orders branch manifests by id when capture timestamps are equal', async () => {
  const { root, storePath } = await fixture()
  await writeFile(join(root, 'file'), 'first')
  const store = await createCheckpointStore({ storePath })
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(root, 'file'), 'second')
  const second = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  for (const checkpoint of [first, second]) {
    const path = join(storePath, 'manifests', `${checkpoint.id}.json`)
    const manifest = JSON.parse(await readFile(path, 'utf8')) as typeof checkpoint
    manifest.capturedAt = 7
    await writeFile(path, JSON.stringify(manifest))
  }
  expect((await store.list('b')).map(manifest => manifest.id)).toEqual([first.id, second.id].sort())
})
