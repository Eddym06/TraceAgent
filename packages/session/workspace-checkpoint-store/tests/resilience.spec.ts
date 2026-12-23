import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work. The 500-file case takes 7 s on an ordinary
// hosted Windows runner and passed 30 s on one whose whole suite ran at a
// fraction of that speed, so this file uses the coverage lane's 90 s budget.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })
import { createCheckpointStore } from '../src/store.ts'

const temp: string[] = []
afterEach(async () => { await Promise.all(temp.splice(0).map(path => rm(path, { recursive: true, force: true }))) })

async function fixture() {
  const parent = await mkdtemp(join(tmpdir(), 'ta-resilience-'))
  temp.push(parent)
  const root = join(parent, 'workspace with spaces')
  const storePath = join(parent, 'store')
  await mkdir(root)
  return { parent, root, storePath, store: await createCheckpointStore({ storePath }) }
}

async function interrupt(mode: 'capture' | 'restore', storePath: string, root: string, marker: string, ids: string[] = []) {
  const child = spawn(process.execPath, ['--import', 'tsx',
    fileURLToPath(new URL('./fixtures/interrupted-operation.ts', import.meta.url)),
    mode, storePath, root, marker, ...ids], { stdio: 'ignore' })
  try {
    const deadline = Date.now() + 15_000
    while (!existsSync(marker)) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error('child did not reach interruption point')
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  } finally {
    child.kill()
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) resolve()
      else child.once('exit', () => { resolve() })
    })
  }
  for (const name of await readdir(join(storePath, 'locks'))) {
    if (name.endsWith('.heartbeat')) await utimes(join(storePath, 'locks', name), new Date(0), new Date(0))
  }
}

it('removes orphan blobs after a process dies during capture and preserves complete manifests', async () => {
  const b = await fixture()
  await writeFile(join(b.root, 'file.txt'), 'before')
  const complete = await b.store.capture({ roots: [b.root], branchId: 'kept', sessionId: 's' })
  await writeFile(join(b.root, 'file.txt'), 'after')
  await interrupt('capture', b.storePath, b.root, join(b.parent, 'capture-paused'))
  const reopened = await createCheckpointStore({ storePath: b.storePath })
  expect((await reopened.gc()).blobsRemoved).toBe(1)
  expect((await reopened.get(complete.id)).id).toBe(complete.id)
  expect(await reopened.list('interrupted')).toEqual([])
})

it('rolls back an interrupted restore from its durable journal', async () => {
  const b = await fixture()
  await writeFile(join(b.root, 'file.txt'), 'before')
  const before = await b.store.capture({ roots: [b.root], branchId: 'b', sessionId: 's' })
  await writeFile(join(b.root, 'file.txt'), 'after')
  const after = await b.store.capture({ roots: [b.root], branchId: 'b', sessionId: 's' })
  await writeFile(join(b.root, 'file.txt'), 'before')
  await interrupt('restore', b.storePath, b.root, join(b.parent, 'restore-paused'), [after.id, before.id])
  expect(await readFile(join(b.root, 'file.txt'), 'utf8')).toBe('after')
  const reopened = await createCheckpointStore({ storePath: b.storePath })
  await reopened.gc()
  expect(await readFile(join(b.root, 'file.txt'), 'utf8')).toBe('before')
  expect(await readdir(join(b.storePath, 'journal'))).toEqual([])
})

it('does not publish a manifest on simulated ENOSPC', async () => {
  const b = await fixture()
  await writeFile(join(b.root, 'file.txt'), 'content')
  const failed = await createCheckpointStore({ storePath: b.storePath }, {
    afterBlobPersist: async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }) },
  })
  await expect(failed.capture({ roots: [b.root], branchId: 'b', sessionId: 's' })).rejects.toMatchObject({ code: 'ENOSPC' })
  expect(await b.store.list('b')).toEqual([])
  expect((await b.store.gc()).blobsRemoved).toBe(1)
})

it('captures 500 Unicode paths without changing their spelling', async () => {
  const b = await fixture()
  for (let i = 0; i < 500; i += 1) await writeFile(join(b.root, `archivo-ñ-漢字-😀-${i}.txt`), String(i))
  const manifest = await b.store.capture({ roots: [b.root], branchId: 'unicode', sessionId: 's' })
  expect(manifest.roots[0]?.entries).toHaveLength(500)
  expect(manifest.roots[0]?.entries.map(entry => entry.path)).toContain('archivo-ñ-漢字-😀-499.txt')
  expect((await b.store.get(manifest.id)).roots[0]?.entries).toEqual(manifest.roots[0]?.entries)
})

it('records the actual filesystem spelling when paths differ only by case', async () => {
  const b = await fixture()
  await writeFile(join(b.root, 'Alpha.txt'), 'upper')
  await writeFile(join(b.root, 'alpha.txt'), 'lower')
  const physical = (await readdir(b.root)).sort()
  const checkpoint = await b.store.capture({ roots: [b.root], branchId: 'case', sessionId: 's' })
  expect(checkpoint.roots[0]?.entries.map(entry => entry.path).sort()).toEqual(physical)
})
