import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createCheckpointStore } from '../src/index.ts'
import { withCheckpointPerformanceLog } from '../src/performance.ts'

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('writes local success and failure timings for capture, restore, and GC', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-perf-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  const log = join(parent, 'logs', 'checkpoint-perf.jsonl')
  const store = await createCheckpointStore({ storePath: join(parent, 'store'), performanceLogPath: log })
  await writeFile(join(root, 'file.txt'), 'before')
  const first = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const turn = await store.beginTurnCapture({ roots: [root], branchId: 'b', sessionId: 's' })
  await turn.release()
  const mapped = await store.captureMapped({ sourceRoot: root, manifestRoot: root, branchId: 'b', sessionId: 's' })
  await writeFile(join(root, 'file.txt'), 'after')
  const current = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  await store.restore(first.id, { expectedManifestId: current.id })
  await store.release(mapped.id)
  await store.gc()
  await expect(store.capture({ roots: [], branchId: 'b', sessionId: 's' })).rejects.toThrow()
  const entries = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as {
    operation: string
    ok: boolean
    durationMs: number
    time: string
  })
  expect(entries.map(entry => [entry.operation, entry.ok])).toEqual([
    ['capture', true], ['capture', true], ['capture', true], ['capture', true],
    ['restore', true], ['gc', true], ['capture', false],
  ])
  expect(entries.every(entry => entry.durationMs >= 0 && !Number.isNaN(Date.parse(entry.time)))).toBe(true)
})

it('does not let an unwritable log change a checkpoint result and rejects relative log paths', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ta-perf-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(root)
  const plain = await createCheckpointStore({ storePath: join(parent, 'store') })
  expect(withCheckpointPerformanceLog(plain, undefined)).toBe(plain)
  expect(() => withCheckpointPerformanceLog(plain, 'relative.jsonl')).toThrow('must be absolute')
  const wrapped = withCheckpointPerformanceLog(plain, join(parent, 'unwritable.jsonl'), async () => {
    throw new Error('disk unavailable')
  })
  const captured = await wrapped.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  expect((await plain.get(captured.id)).id).toBe(captured.id)
})
