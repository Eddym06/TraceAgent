import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
// Real filesystem work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { approvedConflictWrites, createWorkspaceMerger } from '../src/index.ts'
import { fixture } from './fixture.ts'
import type { MergePlan } from '../src/types.ts'

it('passes all three versions and context to a proposer but waits for explicit approval', async () => {
  const f = await fixture({ 'shared.txt': 'base\n' })
  try {
    await writeFile(join(f.dest, 'shared.txt'), 'dest\n')
    await writeFile(join(f.incoming, 'shared.txt'), 'incoming\n')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const merger = createWorkspaceMerger(f.store)
    const plan = await merger.plan({
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const proposer = vi.fn(async () => 'approved result\n')
    const proposals = await merger.propose(plan, 'user request', proposer)
    expect(proposer).toHaveBeenCalledWith({
      path: 'shared.txt', reason: 'text-overlap', base: 'base\n', dest: 'dest\n', incoming: 'incoming\n', context: 'user request',
    })
    expect(proposals).toEqual([{ path: 'shared.txt', reason: 'text-overlap', mergedText: 'approved result\n' }])
    await expect(merger.apply({ plan, destPhysicalRoot: f.dest, branchId: 'd', sessionId: 'd' }))
      .rejects.toThrow('unresolved conflicts')
    expect(await readFile(join(f.dest, 'shared.txt'), 'utf8')).toBe('dest\n')
    await merger.apply({
      plan, destPhysicalRoot: f.dest, branchId: 'd', sessionId: 'd',
      approvedConflicts: [{ path: proposals[0]!.path, mergedText: proposals[0]!.mergedText }],
    })
    expect(await readFile(join(f.dest, 'shared.txt'), 'utf8')).toBe('approved result\n')
  } finally { await f.cleanup() }
})

it('requires complete unique approvals and rejects non-text proposals', async () => {
  const f = await fixture({ 'binary.bin': Buffer.from([0, 1]) })
  try {
    await writeFile(join(f.dest, 'binary.bin'), Buffer.from([0, 2]))
    await writeFile(join(f.incoming, 'binary.bin'), Buffer.from([0, 3]))
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await createWorkspaceMerger(f.store).plan({
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    await expect(createWorkspaceMerger(f.store).propose(plan, '', async () => 'text')).rejects.toThrow('UTF-8 text')
    expect(() => approvedConflictWrites(plan, [])).toThrow('every merge conflict')
    expect(() => approvedConflictWrites(plan, [{ path: 'binary.bin', mergedText: '' }, { path: 'binary.bin', mergedText: '' }])).toThrow('duplicate')
    expect(() => approvedConflictWrites(plan, [{ path: 'other', mergedText: '' }])).toThrow('not approved')
    expect(() => approvedConflictWrites(plan, [{ path: 'binary.bin', mergedText: undefined as unknown as string }])).toThrow('invalid merge approval')
    expect(approvedConflictWrites(plan, [{ path: 'binary.bin', mergedText: 'replacement' }])).toHaveLength(1)
  } finally { await f.cleanup() }
})

it('covers additions, deletions, and non-file conflict boundaries', async () => {
  const f = await fixture({ 'deleted.txt': 'base' })
  try {
    const noConflicts: MergePlan = {
      baseManifestId: f.baseline.id, destManifestId: f.baseline.id,
      incomingManifestId: f.baseline.id, autoApply: [], textMerge: [], conflicts: [],
    }
    expect(approvedConflictWrites(noConflicts, undefined)).toEqual([])
    expect(approvedConflictWrites(noConflicts, [])).toEqual([])
    expect(() => approvedConflictWrites(noConflicts, [{ path: 'x', mergedText: '' }])).toThrow('no matching conflicts')

    await (await import('node:fs/promises')).rm(join(f.dest, 'deleted.txt'))
    await writeFile(join(f.incoming, 'deleted.txt'), 'incoming')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await createWorkspaceMerger(f.store).plan({
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    expect(approvedConflictWrites(plan, [{ path: 'deleted.txt', mergedText: 'resolved' }])[0]?.entry?.kind).toBe('file')
    const proposed = await createWorkspaceMerger(f.store).propose(plan, 'context', async (request) => {
      expect(request.dest).toBeNull()
      return 'resolved'
    })
    expect(proposed).toHaveLength(1)
    const nonFile: MergePlan = { ...plan, conflicts: [{ path: 'folder', reason: 'kind-conflict', dest: {
      path: 'folder', kind: 'dir', executable: false, readonly: false,
    } }] }
    await expect(createWorkspaceMerger(f.store).propose(nonFile, '', async () => '')).rejects.toThrow('requires text files')
    expect(() => approvedConflictWrites(nonFile, [{ path: 'folder', mergedText: '' }])).toThrow('non-file conflict')
  } finally { await f.cleanup() }
})
