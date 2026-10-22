import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { captureRoot, createBoundedLimiter } from '../src/capture.ts'
import { createCheckpointStore } from '../src/index.ts'
import type { IoLimiter } from '../src/index.ts'

const temporaryPaths: string[] = []

async function workspace(files: number): Promise<{ root: string; storePath: string }> {
  const parent = await mkdtemp(join(tmpdir(), 'ta-io-limiter-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  for (let index = 0; index < files; index += 1) await writeFile(join(root, `file-${index}.txt`), `content ${index}`)
  return { root, storePath: join(parent, 'store') }
}

function watching(inner: IoLimiter): IoLimiter & { calls: () => number } {
  let calls = 0
  return { calls: () => calls, run: (task) => { calls += 1; return inner.run(task) } }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('never runs more tasks than its width and hands slots to waiters in order', async () => {
  const limiter = createBoundedLimiter(3)
  let running = 0
  let peak = 0
  const started: number[] = []
  const tasks = Array.from({ length: 12 }, (_, index) => limiter.run(async () => {
    started.push(index)
    running += 1
    peak = Math.max(peak, running)
    await new Promise(resolve => setTimeout(resolve, 5))
    running -= 1
    return index
  }))
  expect(await Promise.all(tasks)).toEqual([...Array.from({ length: 12 }, (_, index) => index)])
  expect(peak).toBe(3)
  expect(started).toEqual([...started].sort((a, b) => a - b))
})

it('keeps serving after a task fails and uses the default width when none is given', async () => {
  const limiter = createBoundedLimiter(1)
  await expect(limiter.run(async () => { throw new Error('task failed') })).rejects.toThrow('task failed')
  await expect(limiter.run(async () => 'next')).resolves.toBe('next')
  const results = await Promise.all(Array.from({ length: 100 }, (_, index) => createBoundedLimiter().run(async () => index)))
  expect(results).toHaveLength(100)
})

it('scans a large root without exhausting descriptors', async () => {
  const { root } = await workspace(1500)
  const captured = await captureRoot(root)
  expect(captured.manifest.entries).toHaveLength(1500)
}, 60_000)

it('routes scans and blob writes through the configured limiter', async () => {
  const { root, storePath } = await workspace(25)
  const io = watching(createBoundedLimiter(4))
  const store = await createCheckpointStore({ storePath, io })
  const manifest = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  expect(manifest.roots[0]?.entries).toHaveLength(25)
  // One slot per readdir, lstat, readFile (twice: capture and verification) and blob.
  expect(io.calls()).toBeGreaterThan(25 * 4)
  const before = io.calls()
  await store.restore(manifest.id, { expectedManifestId: manifest.id })
  expect(io.calls()).toBeGreaterThan(before)
})

it('reports a blob write failure only after every in-flight write settled', async () => {
  const { root, storePath } = await workspace(30)
  let persisted = 0
  const store = await createCheckpointStore({ storePath, io: createBoundedLimiter(2) }, {
    afterBlobPersist: async () => {
      persisted += 1
      if (persisted === 3) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    },
  })
  await expect(store.capture({ roots: [root], branchId: 'b', sessionId: 's' })).rejects.toMatchObject({ code: 'ENOSPC' })
  // Writes queued behind the failure were skipped instead of piling up afterwards.
  expect(persisted).toBeLessThan(30)
  const settled = persisted
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(persisted).toBe(settled)
})
