import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createCheckpointStore } from '../src/index.ts'
import { measureCheckpointUsage } from '../src/usage.ts'

const temporaryPaths: string[] = []

async function fixture() {
  const parent = await mkdtemp(join(tmpdir(), 'ta-usage-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const storePath = join(parent, 'store')
  await mkdir(root)
  return { root, storePath, store: await createCheckpointStore({ storePath }) }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('counts deduplicated blobs and physical manifests before and after GC', async () => {
  const { root, store, storePath } = await fixture()
  expect(await store.usage()).toEqual({ blobs: 0, manifests: 0, bytesTotal: 0 })
  await writeFile(join(root, 'file.txt'), 'abc')
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const before = await store.usage()
  expect(before.blobs).toBe(1)
  expect(before.manifests).toBe(2)
  expect(before.bytesTotal).toBeGreaterThan(3)
  await store.release(first.id)
  expect((await store.usage()).manifests).toBe(2)
  await store.gc()
  expect((await store.usage()).manifests).toBe(1)
  await writeFile(join(storePath, 'manifests', 'readme.txt'), 'ignored')
  await mkdir(join(storePath, 'blobs', 'aa'))
  await writeFile(join(storePath, 'blobs', 'aa', 'readme.tmp'), 'ignored')
  expect((await measureCheckpointUsage(storePath)).blobs).toBe(1)
  expect((await readFile(join(storePath, 'manifests', 'readme.txt'), 'utf8'))).toBe('ignored')
})

it('rejects unexpected manifest, prefix, and blob entry kinds', async () => {
  const { store, storePath } = await fixture()
  await store.usage()
  const badManifest = join(storePath, 'manifests', 'bad.json')
  await mkdir(badManifest)
  await expect(store.usage()).rejects.toThrow('unexpected checkpoint manifest entry')
  await rm(badManifest, { recursive: true })
  const badPrefix = join(storePath, 'blobs', 'bad-prefix')
  await writeFile(badPrefix, 'wrong kind')
  await expect(store.usage()).rejects.toThrow('unexpected checkpoint blob directory')
  await rm(badPrefix)
  const prefix = join(storePath, 'blobs', 'aa')
  await mkdir(prefix)
  await mkdir(join(prefix, 'a'.repeat(64)))
  await expect(store.usage()).rejects.toThrow('unexpected checkpoint blob')
})
