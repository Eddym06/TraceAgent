import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createCheckpointStore } from '../src/index.ts'
import { readRetained, writeRetained } from '../src/gc.ts'

const temporaryPaths: string[] = []
afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('keeps blobs referenced by live manifests and removes released blobs and manifests', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const storePath = join(parent, 'store')
  await mkdir(root)
  await mkdir(join(root, 'empty'))
  await writeFile(join(root, 'a'), 'a')
  const store = await createCheckpointStore({ storePath })
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await writeFile(join(root, 'a'), 'b')
  const second = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await store.release(first.id)
  const result = await store.gc()
  expect(result.blobsRemoved).toBe(1)
  expect(await readdir(join(storePath, 'manifests'))).toEqual([`${second.id}.json`])
})

it('reads and atomically writes the retained id set in stable order', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-index-'))
  temporaryPaths.push(parent)
  await mkdir(join(parent, 'gc'))
  expect(await readRetained(parent)).toEqual(new Set())
  await writeRetained(parent, new Set(['z', 'a']), async (path, data) => { await writeFile(path, data) })
  expect(JSON.parse(await readFile(join(parent, 'gc', 'retained.json'), 'utf8'))).toEqual({ version: 1, manifestIds: ['a', 'z'] })
  await writeFile(join(parent, 'gc', 'retained.json'), '{')
  await expect(readRetained(parent)).rejects.toThrow()
  await writeFile(join(parent, 'gc', 'retained.json'), JSON.stringify({ version: 2, manifestIds: [] }))
  await expect(readRetained(parent)).rejects.toThrow('invalid retained checkpoint index')
})

it('cleans abandoned temporary files and refuses corrupt retained generations or missing manifests', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-corrupt-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const storePath = join(parent, 'store')
  await mkdir(root)
  await writeFile(join(root, 'a'), 'a')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const manifestPath = join(storePath, 'manifests', `${checkpoint.id}.json`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as typeof checkpoint
  manifest.roots[0]!.generation = 'corrupt'
  await writeFile(manifestPath, JSON.stringify(manifest))
  await expect(store.gc()).rejects.toThrow('invalid checkpoint generation')
  manifest.roots[0]!.generation = createHash('sha256').update(JSON.stringify(manifest.roots[0]!.entries)).digest('hex')
  await writeFile(manifestPath, JSON.stringify(manifest))
  manifest.roots[0]!.entries[0]!.hash = 'not-a-hash'
  manifest.roots[0]!.generation = createHash('sha256').update(JSON.stringify(manifest.roots[0]!.entries)).digest('hex')
  await writeFile(manifestPath, JSON.stringify(manifest))
  await expect(store.gc()).rejects.toThrow('invalid blob hash')
  await rm(manifestPath)
  await expect(store.gc()).rejects.toThrow('manifest is missing')
})

it('rejects unexpected blob paths and removes harmless capture temporaries', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-temp-'))
  temporaryPaths.push(parent)
  const storePath = join(parent, 'store')
  const store = await createCheckpointStore({ storePath })
  await store.gc()
  await mkdir(join(storePath, 'blobs', 'aa'), { recursive: true })
  await writeFile(join(storePath, 'blobs', 'aa', 'partial.tmp'), 'partial')
  await writeFile(join(storePath, 'manifests', 'partial.tmp'), 'partial')
  await writeFile(join(storePath, 'gc', 'partial.tmp'), 'metadata')
  const result = await store.gc()
  expect(result.bytesFreed).toBe(15)
  expect(await readdir(join(storePath, 'blobs'))).toEqual([])
  await mkdir(join(storePath, 'blobs', 'aa'), { recursive: true })
  await writeFile(join(storePath, 'blobs', 'aa', 'wrong-name'), 'bad')
  await expect(store.gc()).rejects.toThrow('invalid checkpoint blob path')
})

it('fails closed on corrupt manifests, missing retained blobs, and malformed storage entries', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-fail-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const storePath = join(parent, 'store')
  await mkdir(root)
  await writeFile(join(root, 'a'), 'a')
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const manifestPath = join(storePath, 'manifests', `${checkpoint.id}.json`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as typeof checkpoint
  manifest.id = 'other-id'
  await writeFile(manifestPath, JSON.stringify(manifest))
  await expect(store.gc()).rejects.toThrow('invalid checkpoint manifest')
  manifest.id = checkpoint.id
  await writeFile(manifestPath, JSON.stringify(manifest))
  await rm(manifestPath)
  await expect(store.gc()).rejects.toThrow('manifest is missing')
  await store.release(checkpoint.id)
  await mkdir(join(storePath, 'blobs', 'aa'), { recursive: true })
  await mkdir(join(storePath, 'blobs', 'aa', 'bad.tmp'))
  await expect(store.gc()).rejects.toThrow('unexpected checkpoint temp entry')
  await rm(join(storePath, 'blobs', 'aa', 'bad.tmp'), { recursive: true })
  await rm(join(storePath, 'blobs', 'aa'), { recursive: true })
  await mkdir(join(storePath, 'gc', 'bad.tmp'))
  await expect(store.gc()).rejects.toThrow('unexpected checkpoint metadata temp entry')
  await rm(join(storePath, 'gc', 'bad.tmp'), { recursive: true })
  await writeFile(join(storePath, 'blobs', 'wrong-prefix'), 'bad')
  await expect(store.gc()).rejects.toThrow('unexpected entry in checkpoint blob store')
})

it('rejects a non-file entry where a content-addressed blob should live', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-checkpoint-gc-entry-'))
  temporaryPaths.push(parent)
  const storePath = join(parent, 'store')
  const store = await createCheckpointStore({ storePath })
  await store.gc()
  await mkdir(join(storePath, 'blobs', 'aa', 'a'.repeat(64)), { recursive: true })
  await expect(store.gc()).rejects.toThrow('unexpected checkpoint blob entry')
})
