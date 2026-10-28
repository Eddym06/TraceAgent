import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
// Real filesystem and process work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createBranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { SessionWorkspaceMerger } from '../src/workspace-merge.ts'

const temp: string[] = []
// Windows refuses to remove a directory while a handle inside it is still
// closing, which the lease heartbeat and the checkpoint writers can be doing in
// the same tick; the retries are the documented remedy for ENOTEMPTY/EBUSY.
afterEach(async () => {
  await Promise.all(temp.splice(0).map(path => rm(path, {
    recursive: true, force: true, maxRetries: 10, retryDelay: 50,
  })))
})

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'ta-api-merge-'))
  temp.push(home)
  const logical = join(home, 'logical')
  await mkdir(logical)
  await writeFile(join(logical, 'shared.txt'), 'base\n')
  const store = await createCheckpointStore({ storePath: join(home, 'checkpoints') })
  const views = createBranchViewRegistry({ viewsRoot: join(home, 'views'), store })
  const parent = await views.create({ branchId: 'parent', sessionId: 'parent', logicalRoot: logical })
  const base = await store.capture({ roots: [parent.physicalRoot], branchId: 'parent', sessionId: 'parent' })
  const child = await views.create({ branchId: 'child', sessionId: 'child', logicalRoot: logical, manifestId: base.id })
  const propose = vi.fn(async () => 'combined\n')
  const merger = new SessionWorkspaceMerger({ store, views, parentOf: async () => 'parent', propose })
  return { logical, store, views, parent, child, base, merger, propose }
}

it('previews, proposes and applies only explicit approvals to the parent view', async () => {
  const f = await fixture()
  await writeFile(join(f.parent.physicalRoot, 'shared.txt'), 'dest\n')
  await writeFile(join(f.child.physicalRoot, 'shared.txt'), 'incoming\n')
  const preview = await f.merger.preview('child')
  expect(preview.parentSessionId).toBe('parent')
  expect(preview.plan.conflicts.map(item => item.path)).toEqual(['shared.txt'])
  const proposals = await f.merger.propose('child', preview.plan, 'context')
  expect(f.propose).toHaveBeenCalledWith({
    path: 'shared.txt', reason: 'text-overlap', base: 'base\n', dest: 'dest\n', incoming: 'incoming\n', context: 'context',
  })
  await expect(f.merger.apply('child', preview.plan, [])).rejects.toThrow('every merge conflict')
  expect(await readFile(join(f.parent.physicalRoot, 'shared.txt'), 'utf8')).toBe('dest\n')
  await f.merger.apply('child', preview.plan, [{ path: 'shared.txt', mergedText: proposals[0]!.mergedText }])
  expect(await readFile(join(f.parent.physicalRoot, 'shared.txt'), 'utf8')).toBe('combined\n')
  expect(await readFile(join(f.child.physicalRoot, 'shared.txt'), 'utf8')).toBe('incoming\n')
  expect(await readFile(join(f.logical, 'shared.txt'), 'utf8')).toBe('base\n')
})

it('rejects missing ancestry and forged manifest ownership', async () => {
  const f = await fixture()
  const missingParent = new SessionWorkspaceMerger({
    store: f.store, views: f.views, parentOf: async () => undefined, propose: f.propose,
  })
  await expect(missingParent.preview('child')).rejects.toThrow('no parent')
  await expect(f.merger.preview('other')).rejects.toThrow('no rewindable branch')
  const preview = await f.merger.preview('child')
  await expect(f.merger.propose('child', { ...preview.plan, baseManifestId: 'forged' }, ''))
    .rejects.toThrow('base checkpoint changed')
  await expect(f.merger.apply('child', { ...preview.plan, incomingManifestId: f.base.id }, []))
    .rejects.toThrow('does not belong')
  const wrongViews = { ...f.views, get: async (id: string) => id === 'child'
    ? { ...f.child, logicalRoot: join(f.logical, 'other') }
    : f.views.get(id) }
  const wrong = new SessionWorkspaceMerger({ store: f.store, views: wrongViews, parentOf: async () => 'parent', propose: f.propose })
  await expect(wrong.preview('child')).rejects.toThrow('lineage does not match')
})

it('releases preview checkpoints if capture or planning fails', async () => {
  const f = await fixture()
  const released = vi.fn(async (id: string) => { await f.store.release(id) })
  const failedCapture = new SessionWorkspaceMerger({
    store: { ...f.store, release: released, captureMapped: async () => { throw new Error('capture failed') } },
    views: f.views, parentOf: async () => 'parent', propose: f.propose,
  })
  await expect(failedCapture.preview('child')).rejects.toThrow('capture failed')
  expect(released).toHaveBeenCalledTimes(1)
  released.mockClear()
  const failedPlan = new SessionWorkspaceMerger({
    store: { ...f.store, release: released, captureMapped: async () => ({ ...f.base, id: 'missing' }) },
    views: f.views, parentOf: async () => 'parent', propose: f.propose,
  })
  await expect(failedPlan.preview('child')).rejects.toThrow('not retained')
  expect(released).toHaveBeenCalledTimes(2)
})
