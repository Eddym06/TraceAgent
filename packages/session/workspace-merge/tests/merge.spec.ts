import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
// Real filesystem work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { buildMergePlan } from '../src/merge.ts'
import { fixture } from './fixture.ts'

it('plans independent edits and a clean textual three-way merge', async () => {
  const f = await fixture({ 'left.txt': 'left', 'right.txt': 'right', 'shared.txt': 'a\nb\nc\n' })
  try {
    await writeFile(join(f.dest, 'left.txt'), 'dest')
    await writeFile(join(f.incoming, 'right.txt'), 'incoming')
    await writeFile(join(f.dest, 'shared.txt'), 'A\nb\nc\n')
    await writeFile(join(f.incoming, 'shared.txt'), 'a\nb\nC\n')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    expect(plan.conflicts).toEqual([])
    expect(plan.autoApply.map(entry => entry.path)).toEqual(['right.txt', 'shared.txt'])
    expect(plan.textMerge).toEqual([{ path: 'shared.txt', mergedText: 'A\nb\nC\n' }])
  } finally { await f.cleanup() }
})

it('classifies overlap, delete-versus-edit, binary double edits, and double additions', async () => {
  const f = await fixture({ 'text.txt': 'one\n', 'deleted.txt': 'before', 'binary.bin': Buffer.from([0, 1]) })
  try {
    await writeFile(join(f.dest, 'text.txt'), 'left\n')
    await writeFile(join(f.incoming, 'text.txt'), 'right\n')
    await rm(join(f.dest, 'deleted.txt'))
    await writeFile(join(f.incoming, 'deleted.txt'), 'edited')
    await writeFile(join(f.dest, 'binary.bin'), Buffer.from([0, 2]))
    await writeFile(join(f.incoming, 'binary.bin'), Buffer.from([0, 3]))
    await writeFile(join(f.dest, 'new.txt'), 'left')
    await writeFile(join(f.incoming, 'new.txt'), 'right')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    expect(Object.fromEntries(plan.conflicts.map(entry => [entry.path, entry.reason]))).toEqual({
      'binary.bin': 'binary', 'deleted.txt': 'delete-vs-edit', 'new.txt': 'both-added', 'text.txt': 'text-overlap',
    })
  } finally { await f.cleanup() }
})

it('classifies edit-versus-delete, kind changes, and a shared text edit already present in the destination', async () => {
  const f = await fixture({
    'deleted.txt': 'base', 'kind.txt': 'base', 'shared.txt': 'a\nb\nc\n',
  })
  try {
    await writeFile(join(f.dest, 'deleted.txt'), 'edited')
    await rm(join(f.incoming, 'deleted.txt'))
    await rm(join(f.dest, 'kind.txt'))
    await mkdir(join(f.dest, 'kind.txt'))
    await writeFile(join(f.incoming, 'kind.txt'), 'incoming')
    await writeFile(join(f.dest, 'shared.txt'), 'A\nb\nC\n')
    await writeFile(join(f.incoming, 'shared.txt'), 'A\nb\nc\n')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    expect(plan.conflicts.map(entry => [entry.path, entry.reason])).toEqual([
      ['deleted.txt', 'delete-vs-edit'], ['kind.txt', 'kind-conflict'],
    ])
    expect(plan.textMerge).toEqual([{ path: 'shared.txt', mergedText: 'A\nb\nC\n' }])
    expect(plan.autoApply).toEqual([])
  } finally { await f.cleanup() }
})

it('rejects mixed capture policies and manifests containing multiple roots', async () => {
  const f = await fixture({ 'one.txt': 'base' })
  try {
    const destManifest = await f.store.capture({ roots: [f.dest], branchId: 'dest', sessionId: 'dest' })
    const mixed = await f.store.capture({
      roots: [f.incoming], branchId: 'incoming', sessionId: 'incoming', captureNodeModules: true,
    })
    await expect(buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: mixed.id,
    })).rejects.toThrow('same capture policy')
    const multiple = await f.store.capture({ roots: [f.base, f.incoming], branchId: 'multiple', sessionId: 'multiple' })
    await expect(buildMergePlan(f.store, {
      baseManifestId: multiple.id, destManifestId: destManifest.id, incomingManifestId: destManifest.id,
    })).rejects.toThrow('one checkpoint root')
  } finally { await f.cleanup() }
})
