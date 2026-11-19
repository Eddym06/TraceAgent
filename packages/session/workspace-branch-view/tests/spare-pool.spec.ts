import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, stat, symlink, utimes, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createCheckpointStore } from '../../workspace-checkpoint-store/src/index.ts'
import { claimSpare, noteWorkspaceUsed, prepareSpare, recentWorkspaces } from '../src/spare-pool.ts'
import { createBranchViewRegistry, prepareBranchSpares } from '../src/index.ts'
import type { BranchViewConfig, IoLimiter, WorkspaceSyncOperations } from '../src/index.ts'

const temporaryPaths: string[] = []

async function fixture(): Promise<{ root: string; viewsRoot: string; storePath: string; config: BranchViewConfig }> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ta-spares-')))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const viewsRoot = join(parent, 'views')
  await mkdir(root)
  await mkdir(viewsRoot)
  await writeFile(join(root, 'stable.txt'), 'stable')
  await writeFile(join(root, 'edited.txt'), 'before')
  await mkdir(join(root, 'dir'))
  await writeFile(join(root, 'dir', 'inner.txt'), 'inner')
  const storePath = join(parent, 'checkpoints')
  const config: BranchViewConfig = {
    viewsRoot,
    store: await createCheckpointStore({ storePath }),
    spares: { max: 2, maxBytes: 1_000_000 },
  }
  return { root, viewsRoot, storePath, config }
}

async function spareNames(viewsRoot: string): Promise<string[]> {
  try {
    return (await readdir(join(viewsRoot, '.spares'), { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name)
  } catch {
    return []
  }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })))
})

it('claims a prepared spare, keeps unchanged files, and applies only the delta', async () => {
  const { root, viewsRoot, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  await expect(registry.prepareSpares({ logicalRoot: root })).resolves.toEqual([await realpath(root)])
  expect(await spareNames(viewsRoot)).toHaveLength(1)
  const [name] = await spareNames(viewsRoot)
  // A marker written only into the spare proves unchanged files are reused, not recopied.
  await writeFile(join(viewsRoot, '.spares', name as string, 'workspace', 'stable.txt'), 'spare-only bytes')
  await writeFile(join(root, 'edited.txt'), 'after!!')
  await writeFile(join(root, 'added.txt'), 'added')
  await rm(join(root, 'dir'), { recursive: true })

  const view = await registry.create({ branchId: 'claimed', sessionId: 'claimed', logicalRoot: root })
  expect(await spareNames(viewsRoot)).toEqual([])
  expect(await readFile(join(view.physicalRoot, 'stable.txt'), 'utf8')).toBe('spare-only bytes')
  expect(await readFile(join(view.physicalRoot, 'edited.txt'), 'utf8')).toBe('after!!')
  expect(await readFile(join(view.physicalRoot, 'added.txt'), 'utf8')).toBe('added')
  await expect(lstat(join(view.physicalRoot, 'dir'))).rejects.toThrow()
  expect(await registry.get('claimed')).toEqual(view)
})

it('copies normally when spares are off or no spare was prepared', async () => {
  const { root, config } = await fixture()
  const { spares: _spares, ...withoutSpares } = config
  const off = createBranchViewRegistry(withoutSpares)
  await expect(off.prepareSpares()).resolves.toEqual([])
  await expect(createBranchViewRegistry({ ...config, spares: { max: 0, maxBytes: 10 } }).prepareSpares()).resolves.toEqual([])
  const first = await off.create({ branchId: 'plain', sessionId: 'plain', logicalRoot: root })
  expect(await readFile(join(first.physicalRoot, 'stable.txt'), 'utf8')).toBe('stable')
  const registry = createBranchViewRegistry(config)
  const second = await registry.create({ branchId: 'no-spare', sessionId: 'no-spare', logicalRoot: root })
  expect(await readFile(join(second.physicalRoot, 'dir', 'inner.txt'), 'utf8')).toBe('inner')
})

it('prepares the recently used workspaces and refreshes a spare in place', async () => {
  const { root, viewsRoot, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  await expect(registry.prepareSpares()).resolves.toEqual([])
  await registry.create({ branchId: 'seen', sessionId: 'seen', logicalRoot: root })
  await expect(registry.prepareSpares()).resolves.toEqual([await realpath(root)])
  const [name] = await spareNames(viewsRoot)
  await writeFile(join(root, 'late.txt'), 'late')
  await expect(registry.prepareSpares()).resolves.toEqual([await realpath(root)])
  expect(await readFile(join(viewsRoot, '.spares', name as string, 'workspace', 'late.txt'), 'utf8')).toBe('late')
  const view = await registry.create({ branchId: 'after-refresh', sessionId: 'after-refresh', logicalRoot: root })
  expect(await readFile(join(view.physicalRoot, 'late.txt'), 'utf8')).toBe('late')
})

it('skips stale recent workspaces but reports an explicit bad workspace', async () => {
  const { root, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  const view = await registry.create({ branchId: 'stale', sessionId: 'stale', logicalRoot: root })
  await rm(root, { recursive: true })
  await expect(registry.prepareSpares()).resolves.toEqual([])
  await expect(registry.prepareSpares({ logicalRoot: root })).rejects.toThrow()
  expect(view.logicalRoot).toBeDefined()
})

it('does not keep a spare for a workspace over the byte limit', async () => {
  const { root, viewsRoot, config } = await fixture()
  await writeFile(join(root, 'big.bin'), Buffer.alloc(5000))
  const registry = createBranchViewRegistry({ ...config, spares: { max: 2, maxBytes: 1000 } })
  await expect(registry.prepareSpares({ logicalRoot: root })).resolves.toEqual([])
  expect(await spareNames(viewsRoot)).toEqual([])
  // Growing past the limit after a spare exists discards it.
  const roomy = createBranchViewRegistry(config)
  await rm(join(root, 'big.bin'))
  await expect(roomy.prepareSpares({ logicalRoot: root })).resolves.toEqual([await realpath(root)])
  await writeFile(join(root, 'big.bin'), Buffer.alloc(2_000_000))
  await expect(roomy.prepareSpares({ logicalRoot: root })).resolves.toEqual([])
  expect(await spareNames(viewsRoot)).toEqual([])
})

it('falls back to a full copy when spare metadata is corrupt or from another format', async () => {
  const { root, viewsRoot, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  await registry.prepareSpares({ logicalRoot: root })
  const [name] = await spareNames(viewsRoot)
  const metadata = join(viewsRoot, '.spares', name as string, 'spare.json')
  for (const content of ['{not json', JSON.stringify({ format: 99 }), JSON.stringify({ format: 1, logicalRoot: root, record: { entries: 'nope' } })]) {
    await writeFile(metadata, content)
    const branchId = `fallback-${Math.abs(content.length)}`
    const view = await registry.create({ branchId, sessionId: branchId, logicalRoot: root })
    expect(await readFile(join(view.physicalRoot, 'stable.txt'), 'utf8')).toBe('stable')
    expect(await spareNames(viewsRoot)).toEqual([name])
  }
})

it('lets exactly one of two concurrent sessions claim the spare and both get a correct view', async () => {
  const { root, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  await registry.prepareSpares({ logicalRoot: root })
  const [first, second] = await Promise.all([
    registry.create({ branchId: 'race-a', sessionId: 'race-a', logicalRoot: root }),
    registry.create({ branchId: 'race-b', sessionId: 'race-b', logicalRoot: root }),
  ])
  for (const view of [first, second]) {
    expect(await readFile(join(view.physicalRoot, 'dir', 'inner.txt'), 'utf8')).toBe('inner')
    expect(await readFile(join(view.physicalRoot, 'edited.txt'), 'utf8')).toBe('before')
  }
  await writeFile(join(first.physicalRoot, 'edited.txt'), 'only a')
  expect(await readFile(join(second.physicalRoot, 'edited.txt'), 'utf8')).toBe('before')
})

it('rebases absolute links inside a claimed spare to the view that now owns it', async () => {
  const { root, viewsRoot, config } = await fixture()
  await symlink(join(root, 'stable.txt'), join(root, 'absolute-link'))
  await symlink('stable.txt', join(root, 'relative-link'))
  const registry = createBranchViewRegistry(config)
  await registry.prepareSpares({ logicalRoot: root })
  const [name] = await spareNames(viewsRoot)
  expect(await readlink(join(viewsRoot, '.spares', name as string, 'workspace', 'absolute-link'))).toBe(join(viewsRoot, '.spares', name as string, 'workspace', 'stable.txt'))
  const view = await registry.create({ branchId: 'links', sessionId: 'links', logicalRoot: root })
  expect(await readlink(join(view.physicalRoot, 'absolute-link'))).toBe(join(view.physicalRoot, 'stable.txt'))
  expect(await readlink(join(view.physicalRoot, 'relative-link'))).toBe('stable.txt')
  expect(await readFile(join(view.physicalRoot, 'absolute-link'), 'utf8')).toBe('stable')
})

it('keeps only the most recently refreshed spares', async () => {
  const { root, viewsRoot, config } = await fixture()
  const other = join(root, '..', 'other-workspace')
  await mkdir(other)
  await writeFile(join(other, 'file.txt'), 'other')
  const third = join(root, '..', 'third-workspace')
  await mkdir(third)
  await writeFile(join(third, 'file.txt'), 'third')
  const small = { ...config, spares: { max: 2, maxBytes: 1_000_000 } }
  for (const workspace of [root, other, third]) await prepareBranchSpares(small, { logicalRoot: workspace })
  expect(await spareNames(viewsRoot)).toHaveLength(2)
  const survivors = new Set(await spareNames(viewsRoot))
  await prepareBranchSpares(small, { logicalRoot: third })
  expect(new Set(await spareNames(viewsRoot))).toEqual(survivors)
})

it('discards a spare whose sync fails and tells the caller to copy', async () => {
  const { root, viewsRoot } = await fixture()
  const context = { config: { max: 2, maxBytes: 1_000_000 }, sparesRoot: join(viewsRoot, '.spares') }
  await expect(claimSpare(context, root, join(viewsRoot, 'dest-none'), join(viewsRoot, 'final'))).resolves.toBe(false)
  await prepareSpare(context, root)
  await writeFile(join(root, 'edited.txt'), 'changed so a copy is needed')
  const failing: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm,
    copyFile: async () => { throw new Error('sync failed') },
  }
  const destination = join(viewsRoot, 'dest-fail')
  await expect(claimSpare({ ...context, files: failing }, root, destination, join(viewsRoot, 'final'))).resolves.toBe(false)
  await expect(lstat(destination)).rejects.toThrow()
  expect(await spareNames(viewsRoot)).toEqual([])
})

it('does not claim when another process already took the workspace directory', async () => {
  const { root, viewsRoot } = await fixture()
  const context = { config: { max: 2, maxBytes: 1_000_000 }, sparesRoot: join(viewsRoot, '.spares') }
  await prepareSpare(context, root)
  const [name] = await spareNames(viewsRoot)
  await rm(join(viewsRoot, '.spares', name as string, 'workspace'), { recursive: true })
  await expect(claimSpare(context, root, join(viewsRoot, 'dest-taken'), join(viewsRoot, 'final'))).resolves.toBe(false)
})

it('tracks recent workspaces most-recent-first, capped, and tolerates unusable state', async () => {
  const { viewsRoot } = await fixture()
  const sparesRoot = join(viewsRoot, '.spares')
  const context = { config: { max: 2, maxBytes: 1 }, sparesRoot }
  await expect(recentWorkspaces(context)).resolves.toEqual([])
  await noteWorkspaceUsed(context, join(viewsRoot, 'one'))
  await noteWorkspaceUsed(context, join(viewsRoot, 'two'))
  await noteWorkspaceUsed(context, join(viewsRoot, 'one'))
  await noteWorkspaceUsed(context, join(viewsRoot, 'three'))
  expect(await recentWorkspaces(context)).toEqual([join(viewsRoot, 'three'), join(viewsRoot, 'one')])
  await writeFile(join(sparesRoot, 'recent-roots.json'), JSON.stringify({ roots: 'nope' }))
  expect(await recentWorkspaces(context)).toEqual([])
  await writeFile(join(sparesRoot, 'recent-roots.json'), JSON.stringify({ roots: [1, 'ok'] }))
  expect(await recentWorkspaces(context)).toEqual(['ok'])
  // A path blocked by a file cannot be written, and that must not surface.
  const blocked = join(viewsRoot, 'blocked')
  await writeFile(blocked, 'file')
  await expect(noteWorkspaceUsed({ ...context, sparesRoot: join(blocked, 'inside') }, 'x')).resolves.toBeUndefined()
  expect(copyFile).toBeDefined()
})

it('leaves standby copies and staged views alone when dropping orphans', async () => {
  const { root, viewsRoot, config } = await fixture()
  const registry = createBranchViewRegistry(config)
  await registry.prepareSpares({ logicalRoot: root })
  await mkdir(join(viewsRoot, '.half-staged.tmp'))
  const alive = await registry.create({ branchId: 'alive', sessionId: 'alive', logicalRoot: root })
  const dropped = await registry.scanAndDropOrphans(() => false)
  expect(dropped).toEqual(['alive'])
  expect(alive.branchId).toBe('alive')
  expect((await readdir(viewsRoot)).sort()).toEqual(['.half-staged.tmp', '.spares'])
})

it('runs standby preparation and the claiming copy through the configured limiters', async () => {
  const { root, config } = await fixture()
  let background = 0
  let foreground = 0
  const counting = (bump: () => void): IoLimiter => ({ run: async (task) => { bump(); return await task() } })
  const registry = createBranchViewRegistry({
    ...config,
    io: counting(() => { foreground += 1 }),
    backgroundIo: counting(() => { background += 1 }),
  })
  await registry.prepareSpares({ logicalRoot: root })
  expect(background).toBeGreaterThan(0)
  expect(foreground).toBe(0)
  await registry.create({ branchId: 'claimed-io', sessionId: 'claimed-io', logicalRoot: root })
  const claimedTasks = foreground
  expect(claimedTasks).toBeGreaterThan(0)
  // Without a spare the same view is a full copy through the foreground limiter too.
  foreground = 0
  await registry.create({ branchId: 'copied-io', sessionId: 'copied-io', logicalRoot: root })
  expect(foreground).toBeGreaterThan(0)
  // Preparation falls back to the foreground limiter when no background one is given.
  foreground = 0
  await createBranchViewRegistry({ ...config, io: counting(() => { foreground += 1 }) }).prepareSpares({ logicalRoot: root })
  expect(foreground).toBeGreaterThan(0)
})

it('ranks spares with missing or unreadable metadata as oldest when pruning', async () => {
  const { root, viewsRoot, config } = await fixture()
  const spares = join(viewsRoot, '.spares')
  await mkdir(join(spares, 'no-metadata'), { recursive: true })
  await mkdir(join(spares, 'no-timestamp'), { recursive: true })
  await writeFile(join(spares, 'no-timestamp', 'spare.json'), JSON.stringify({ format: 1 }))
  await createBranchViewRegistry({ ...config, spares: { max: 1, maxBytes: 1_000_000 } }).prepareSpares({ logicalRoot: root })
  expect(await spareNames(viewsRoot)).toHaveLength(1)
  expect(await spareNames(viewsRoot)).not.toContain('no-metadata')
  expect(await spareNames(viewsRoot)).not.toContain('no-timestamp')
})

it('reports no orphans when the views root does not exist and rethrows other listing errors', async () => {
  const { viewsRoot, config } = await fixture()
  const missing = createBranchViewRegistry({ ...config, viewsRoot: join(viewsRoot, 'missing') })
  await expect(missing.scanAndDropOrphans(() => false)).resolves.toEqual([])
  const denied = createBranchViewRegistry(config, {
    lstat, rm, readFile: async (path, encoding) => await readFile(path, encoding),
    readdir: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) },
  })
  await expect(denied.scanAndDropOrphans(() => false)).rejects.toThrow('denied')
})

it('surfaces a copy failure other than the size limit when preparing a spare', async () => {
  const { root, viewsRoot } = await fixture()
  const failing: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm,
    copyFile: async () => { throw new Error('read error') },
  }
  const context = { config: { max: 2, maxBytes: 1_000_000 }, sparesRoot: join(viewsRoot, '.spares'), files: failing }
  await expect(prepareSpare(context, root)).rejects.toThrow('read error')
  expect(await spareNames(viewsRoot)).toEqual([])
  expect((await readdir(join(viewsRoot, '.spares'))).filter(name => name.endsWith('.tmp'))).toEqual([])
  // The partial copy is set aside rather than deleted, and the next preparation clears it.
  const aside = (await readdir(join(viewsRoot, '.spares'))).filter(name => name.endsWith('.stale'))
  expect(aside).toHaveLength(1)
  const { files: _failing, ...healthy } = context
  await prepareSpare(healthy, root)
  expect((await readdir(join(viewsRoot, '.spares'))).filter(name => name.endsWith('.stale'))).toEqual([])
})

it('deletes abandoned staging directories but leaves a fresh one from a live process alone', async () => {
  const { root, viewsRoot } = await fixture()
  const sparesRoot = join(viewsRoot, '.spares')
  await mkdir(join(sparesRoot, '.old-process.tmp'), { recursive: true })
  await mkdir(join(sparesRoot, '.live-process.tmp'), { recursive: true })
  await mkdir(join(sparesRoot, '.cancelled.stale'), { recursive: true })
  await mkdir(join(sparesRoot, '.unrelated'), { recursive: true })
  const long = new Date(Date.now() - 7 * 60 * 60 * 1000)
  await utimes(join(sparesRoot, '.old-process.tmp'), long, long)
  await prepareSpare({ config: { max: 2, maxBytes: 1_000_000 }, sparesRoot }, root)
  expect((await readdir(sparesRoot)).filter(name => name.startsWith('.')).sort()).toEqual(['.live-process.tmp', '.unrelated'])
})

it('lists orphans with the default directory reader when custom operations omit one', async () => {
  const { root, config } = await fixture()
  const registry = createBranchViewRegistry(config, {
    lstat, rm, readFile: async (path, encoding) => await readFile(path, encoding),
  })
  await registry.create({ branchId: 'orphan', sessionId: 'orphan', logicalRoot: root })
  await expect(registry.scanAndDropOrphans(() => false)).resolves.toEqual(['orphan'])
})

it('reports a spare claimed away during a refresh as not prepared instead of failing', async () => {
  const { root, viewsRoot } = await fixture()
  const context = { config: { max: 2, maxBytes: 1_000_000 }, sparesRoot: join(viewsRoot, '.spares') }
  await expect(prepareSpare(context, root)).resolves.toBe(true)
  await writeFile(join(root, 'edited.txt'), 'changed so the refresh has work to do')
  const claimedAway: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, rm, copyFile,
    chmod: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }) },
  }
  await expect(prepareSpare({ ...context, files: claimedAway }, root)).resolves.toBe(false)
})
