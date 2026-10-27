import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
// Real filesystem work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import { applyManifest } from '../../workspace-checkpoint-store/src/restore.ts'
import { applyMergePlan, entryMode, safeParents, targetPath, writeEntry } from '../src/apply.ts'
import { createWorkspaceMerger } from '../src/index.ts'
import { buildMergePlan } from '../src/merge.ts'
import { MergeConflictError, MergeStaleDestinationError } from '../src/types.ts'
import { fixture } from './fixture.ts'

it('applies independent edits through the checkpoint restore transaction', async () => {
  const f = await fixture({ 'left.txt': 'base-left', 'right.txt': 'base-right' })
  try {
    await writeFile(join(f.dest, 'left.txt'), 'dest-left')
    await writeFile(join(f.incoming, 'right.txt'), 'incoming-right')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const result = await applyMergePlan(f.store, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' })
    expect((await f.store.get(result.resultManifestId)).roots[0]?.root).toBe(f.dest)
    expect(await readFile(join(f.dest, 'left.txt'), 'utf8')).toBe('dest-left')
    expect(await readFile(join(f.dest, 'right.txt'), 'utf8')).toBe('incoming-right')
    expect(await readFile(join(f.incoming, 'right.txt'), 'utf8')).toBe('incoming-right')
  } finally { await f.cleanup() }
})

it('applies a clean text merge, additions under new directories, and deletions', async () => {
  const f = await fixture({ 'shared.txt': 'a\nb\nc\n', 'obsolete.txt': 'old', 'obsolete2.txt': 'old2' })
  try {
    await writeFile(join(f.dest, 'shared.txt'), 'A\nb\nc\n')
    await writeFile(join(f.incoming, 'shared.txt'), 'a\nb\nC\n')
    await rm(join(f.incoming, 'obsolete.txt'))
    await rm(join(f.incoming, 'obsolete2.txt'))
    await mkdir(join(f.incoming, 'nested'))
    await writeFile(join(f.incoming, 'nested', 'new.txt'), 'added')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const merger = createWorkspaceMerger(f.store)
    const plan = await merger.plan({
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const result = await merger.apply({ plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' })
    expect(result.resultManifestId).toEqual(expect.any(String))
    expect(await readFile(join(f.dest, 'shared.txt'), 'utf8')).toBe('A\nb\nC\n')
    expect(await readFile(join(f.dest, 'nested', 'new.txt'), 'utf8')).toBe('added')
    expect(await readdir(f.dest)).not.toContain('obsolete.txt')
    expect(await readdir(f.dest)).not.toContain('obsolete2.txt')
  } finally { await f.cleanup() }
})

it('replaces an unchanged file with an incoming directory and preserves existing directory contents', async () => {
  const f = await fixture({ 'node': 'old', 'kept/file.txt': 'keep' })
  try {
    await rm(join(f.incoming, 'node'))
    await mkdir(join(f.incoming, 'node'))
    await writeFile(join(f.incoming, 'node', 'child.txt'), 'child')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    expect(plan.conflicts).toEqual([])
    await applyMergePlan(f.store, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' })
    expect(await readFile(join(f.dest, 'node', 'child.txt'), 'utf8')).toBe('child')
    await writeEntry(f.store, f.dest, {
      path: 'kept', action: 'incoming', entry: { path: 'kept', kind: 'dir', executable: true, readonly: false },
    })
    expect(await readFile(join(f.dest, 'kept', 'file.txt'), 'utf8')).toBe('keep')
  } finally { await f.cleanup() }
})

it('refuses unresolved conflicts and returns a fresh plan when the destination changes', async () => {
  const f = await fixture({ 'shared.txt': 'base\n', 'one.txt': 'base' })
  try {
    await writeFile(join(f.dest, 'shared.txt'), 'left\n')
    await writeFile(join(f.incoming, 'shared.txt'), 'right\n')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const conflicted = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    await expect(applyMergePlan(f.store, { plan: conflicted, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toBeInstanceOf(MergeConflictError)

    await writeFile(join(f.incoming, 'shared.txt'), 'base\n')
    await writeFile(join(f.incoming, 'one.txt'), 'incoming')
    const freshIncoming = await f.store.capture({ roots: [f.incoming], branchId: 'incoming', sessionId: 'incoming' })
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: freshIncoming.id,
    })
    await writeFile(join(f.dest, 'one.txt'), 'external')
    await expect(applyMergePlan(f.store, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toBeInstanceOf(MergeStaleDestinationError)
    expect(await readFile(join(f.dest, 'one.txt'), 'utf8')).toBe('external')
  } finally { await f.cleanup() }
})

it('keeps the destination intact if applying the staged candidate fails', async () => {
  const f = await fixture({ 'file.txt': 'base' })
  try {
    await writeFile(join(f.incoming, 'file.txt'), 'incoming')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const brokenStore = {
      ...f.store,
      async restore() { throw new Error('simulated restore failure') },
    }
    await expect(applyMergePlan(brokenStore, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toThrow('simulated restore failure')
    expect(await readFile(join(f.dest, 'file.txt'), 'utf8')).toBe('base')
  } finally { await f.cleanup() }
})

it('rolls back the destination if restore fails after writing the merged candidate', async () => {
  const f = await fixture({ 'file.txt': 'base' })
  try {
    await writeFile(join(f.incoming, 'file.txt'), 'incoming')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const interrupted = await createCheckpointStore({ storePath: join(f.parent, 'store') }, {
      async applyManifest(...args) {
        await applyManifest(...args)
        throw new Error('injected failure after destination mutation')
      },
    })
    await expect(applyMergePlan(interrupted, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toThrow('injected failure after destination mutation')
    expect(await readFile(join(f.dest, 'file.txt'), 'utf8')).toBe('base')
  } finally { await f.cleanup() }
})

it('rejects altered plans, invalid destination manifests, and explicit node_modules staging', async () => {
  const f = await fixture({ 'file.txt': 'base' })
  try {
    await writeFile(join(f.incoming, 'file.txt'), 'incoming')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const options = {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    }
    const plan = await buildMergePlan(f.store, options)
    await expect(applyMergePlan(f.store, {
      plan: { ...plan, autoApply: [] }, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest',
    })).rejects.toThrow('changed after review')

    let destReads = 0
    const invalidRoots = {
      ...f.store,
      async get(id: string) {
        const manifest = await f.store.get(id)
        if (id === destManifest.id && ++destReads === 2) return { ...manifest, roots: [] }
        return manifest
      },
    }
    await expect(applyMergePlan(invalidRoots, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toThrow('must contain one root')

    const baseWithModules = await f.store.capture({ roots: [f.base], branchId: 'base', sessionId: 'base', captureNodeModules: true })
    const destWithModules = await f.store.capture({ roots: [f.dest], branchId: 'dest', sessionId: 'dest', captureNodeModules: true })
    const incomingWithModules = await f.store.capture({ roots: [f.incoming], branchId: 'incoming', sessionId: 'incoming', captureNodeModules: true })
    const modulesPlan = await buildMergePlan(f.store, {
      baseManifestId: baseWithModules.id, destManifestId: destWithModules.id, incomingManifestId: incomingWithModules.id,
    })
    await expect(applyMergePlan(f.store, {
      plan: modulesPlan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest',
    })).rejects.toThrow('cannot stage an explicit node_modules capture')
  } finally { await f.cleanup() }
})

it('returns a refreshed plan if the transactional restore detects a late external write', async () => {
  const f = await fixture({ 'file.txt': 'base' })
  try {
    await writeFile(join(f.incoming, 'file.txt'), 'incoming')
    const { destManifest, incomingManifest } = await f.captureHeads()
    const plan = await buildMergePlan(f.store, {
      baseManifestId: f.baseline.id, destManifestId: destManifest.id, incomingManifestId: incomingManifest.id,
    })
    const contested = {
      ...f.store,
      async restore() { return { restored: [], conflicts: [{ path: 'file.txt', expected: 'base', found: 'external' }] } },
    }
    await expect(applyMergePlan(contested, { plan, destPhysicalRoot: f.dest, branchId: 'dest', sessionId: 'dest' }))
      .rejects.toBeInstanceOf(MergeStaleDestinationError)
    expect(await readFile(join(f.dest, 'file.txt'), 'utf8')).toBe('base')
  } finally { await f.cleanup() }
})

it('validates staged paths, parent safety, entry metadata, and symlink operations', async () => {
  const f = await fixture({ 'parent.txt': 'file' })
  try {
    for (const path of ['', '../escape', 'a//b', 'a/./b', 'D:/escape']) {
      expect(() => targetPath(f.dest, path)).toThrow('invalid merge path')
    }
    expect(targetPath(f.dest, 'safe.txt')).toBe(join(f.dest, 'safe.txt'))
    await expect(safeParents(f.dest, 'parent.txt/child')).rejects.toThrow('unsafe merge parent')
    await safeParents(f.dest, 'fresh/deeper/file.txt')
    expect(await readdir(join(f.dest, 'fresh'))).toContain('deeper')
    expect(await safeParents(f.dest, 'absent/child', undefined, false)).toBe(false)
    await writeEntry(f.store, f.dest, { path: 'absent/child', action: 'delete' })
    expect(await readdir(f.dest)).not.toContain('absent')
    expect(entryMode({ path: 'x', kind: 'file', executable: true, readonly: true })).toBe(0o555)
    expect(entryMode({ path: 'x', kind: 'file', executable: false, readonly: false })).toBe(0o666)
    await expect(writeEntry(f.store, f.dest, { path: 'bad', action: 'incoming' })).rejects.toThrow('missing')
    await expect(writeEntry(f.store, f.dest, {
      path: 'link', action: 'incoming', entry: { path: 'link', kind: 'symlink', executable: false, readonly: false },
    })).rejects.toThrow('target is missing')
    const createSymlink = vi.fn(async () => {})
    await writeEntry(f.store, f.dest, {
      path: 'link', action: 'incoming', entry: { path: 'link', kind: 'symlink', target: 'target', executable: false, readonly: false },
    }, createSymlink)
    expect(createSymlink).toHaveBeenCalledWith('target', join(f.dest, 'link'))
    await expect(writeEntry(f.store, f.dest, {
      path: 'hashless', action: 'incoming', entry: { path: 'hashless', kind: 'file', executable: false, readonly: false },
    })).rejects.toThrow('invalid checkpoint blob hash')
    await writeEntry(f.store, f.dest, {
      path: 'empty', action: 'merged', entry: { path: 'empty', kind: 'file', executable: false, readonly: false },
    })
    expect(await readFile(join(f.dest, 'empty'), 'utf8')).toBe('')
    const denied = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) }
    await expect(writeEntry(f.store, f.dest, {
      path: 'blocked', action: 'incoming', entry: { path: 'blocked', kind: 'dir', executable: true, readonly: false },
    }, undefined, denied)).rejects.toThrow('denied')
  } finally { await f.cleanup() }
})
