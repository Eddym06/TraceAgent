import { lstat, mkdtemp, mkdir, readFile, readlink, readdir, rm, stat, symlink, writeFile, realpath } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createCheckpointStore } from '../../workspace-checkpoint-store/src/index.ts'
import { assertWorkspaceSymlinksContained, canonicalPotentialBranchPath, copyWorkspaceTree, createBranchViewRegistry, hasExcludedNodeModules, hasExternalWorkspaceSymlink, isAbsoluteWorkspacePath, materializeBranchView, resolveBranchWorkspaceRoot, sessionWorkspacePath, type BranchViewRegistryOperations, type WorkspaceCopyOperations, type WorkspaceSymlinkAuditOperations } from '../src/index.ts'

const temporaryPaths: string[] = []

async function fixture(): Promise<{ root: string; viewsRoot: string; storePath: string; parent: string }> {
  // The registry records canonical roots, and `/tmp` IS `/private/tmp` on
  // darwin, so a fixture built from the temp spelling would assert against an
  // identity the registry never keeps.
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ta-branch-view-')))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  const viewsRoot = join(parent, 'views')
  const storePath = join(parent, 'checkpoints')
  await mkdir(root)
  await mkdir(viewsRoot)
  await writeFile(join(root, 'source.txt'), 'base')
  return { root, viewsRoot, storePath, parent }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('detects excluded dependency entries under nested directories without traversing VCS metadata', async () => {
  const { root } = await fixture()
  expect(await hasExcludedNodeModules(root)).toBe(false)
  await mkdir(join(root, '.git', 'node_modules'), { recursive: true })
  expect(await hasExcludedNodeModules(root)).toBe(false)
  await mkdir(join(root, 'nested', 'node_modules'), { recursive: true })
  expect(await hasExcludedNodeModules(root)).toBe(true)
  await rm(join(root, 'nested'), { recursive: true })
  await writeFile(join(root, 'node_modules'), 'ordinary file')
  expect(await hasExcludedNodeModules(root)).toBe(false)
})

it('copies an ordinary file named node_modules because only directories hold dependencies', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  await writeFile(join(root, 'node_modules'), 'ordinary file')
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const branch = await registry.create({ branchId: 'node-modules-file', sessionId: 's', logicalRoot: root })
  expect(await readFile(join(branch.physicalRoot, 'node_modules'), 'utf8')).toBe('ordinary file')
})

it('copies a branch independently, persists its view, and drops only its physical directory', async () => {
  const { root, viewsRoot, storePath, parent } = await fixture()
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'node_modules', 'dependency'), { recursive: true })
  await writeFile(join(root, '.git', 'config'), 'git metadata')
  await writeFile(join(root, 'node_modules', 'dependency', 'index.js'), 'dependency')
  await writeFile(join(parent, 'session.jsonl'), 'session history')
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const first = await registry.create({ branchId: 'branch-a', sessionId: 'session-a', logicalRoot: root })
  const second = await registry.create({ branchId: 'branch-b', sessionId: 'session-b', logicalRoot: root })
  expect(first.physicalRoot).not.toBe(second.physicalRoot)
  await writeFile(join(first.physicalRoot, 'source.txt'), 'only branch a')
  expect(await readFile(join(second.physicalRoot, 'source.txt'), 'utf8')).toBe('base')
  expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('base')
  expect(await readdir(first.physicalRoot)).toEqual(['source.txt'])
  const reopened = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  expect(await reopened.get('branch-a')).toEqual(first)
  await reopened.drop('branch-a')
  await reopened.drop('unknown-branch')
  expect(await reopened.get('branch-a')).toBeUndefined()
  expect(await readFile(join(second.physicalRoot, 'source.txt'), 'utf8')).toBe('base')
  expect(await readFile(join(parent, 'session.jsonl'), 'utf8')).toBe('session history')
})

it('restores a checkpoint into a new branch and preserves the logical root identity', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const checkpoint = await store.capture({ roots: [root], branchId: 'parent', sessionId: 'parent-session' })
  await writeFile(join(root, 'source.txt'), 'later source')
  const registry = createBranchViewRegistry({ viewsRoot, store })
  const branch = await registry.create({ branchId: 'child', sessionId: 'child-session', logicalRoot: root, manifestId: checkpoint.id })
  expect(branch.logicalRoot).toBe(root)
  expect(branch.baseManifestId).toBe(checkpoint.id)
  expect(await registry.get('child')).toEqual(branch)
  expect(await readFile(join(branch.physicalRoot, 'source.txt'), 'utf8')).toBe('base')
})

it('releases and collects branch-owned checkpoints when a view is permanently dropped', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const registry = createBranchViewRegistry({ viewsRoot, store })
  const branch = await registry.create({ branchId: 'owned', sessionId: 'owned', logicalRoot: root })
  const other = await registry.create({ branchId: 'other', sessionId: 'other', logicalRoot: root })
  await writeFile(join(branch.physicalRoot, 'unique.txt'), 'unique branch bytes')
  const owned = await store.capture({ roots: [branch.physicalRoot], branchId: 'owned', sessionId: 'owned' })
  const retained = await store.capture({ roots: [other.physicalRoot], branchId: 'other', sessionId: 'other' })
  const before = await store.usage()

  await registry.drop('owned')

  await expect(store.get(owned.id)).rejects.toThrow('not retained')
  expect((await store.get(retained.id)).id).toBe(retained.id)
  expect((await store.usage()).blobs).toBeLessThan(before.blobs)
  await registry.drop('owned')
})

it('resolves a session branch root only when its durable view matches the session identity', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const view = await registry.create({ branchId: 'session-a', sessionId: 'session-a', logicalRoot: root })
  await expect(resolveBranchWorkspaceRoot(undefined, 'session-a', root)).resolves.toBeUndefined()
  await expect(resolveBranchWorkspaceRoot(registry, 'session-a', undefined)).resolves.toBeUndefined()
  await expect(resolveBranchWorkspaceRoot(registry, 'missing', root)).resolves.toBeUndefined()
  await expect(resolveBranchWorkspaceRoot(registry, 'session-a', root)).resolves.toBe(view.physicalRoot)
  await expect(resolveBranchWorkspaceRoot({ ...registry, get: async () => ({ ...view, sessionId: 'other' }) }, 'session-a', root))
    .rejects.toThrow('does not match session')
  await expect(resolveBranchWorkspaceRoot({ ...registry, get: async () => ({ ...view, logicalRoot: join(root, 'other') }) }, 'session-a', root))
    .rejects.toThrow('does not match session')
})

it('gives a session its branch view, else its cwd, else the current directory', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const view = await registry.create({ branchId: 'session-a', sessionId: 'session-a', logicalRoot: root })
  const session = (id: string, cwd?: string) => ({ id, header: cwd === undefined ? {} : { cwd } })
  await expect(sessionWorkspacePath(registry, session('session-a', root))).resolves.toBe(view.physicalRoot)
  await expect(sessionWorkspacePath(registry, session('missing', root))).resolves.toBe(root)
  await expect(sessionWorkspacePath(undefined, session('session-a', root))).resolves.toBe(root)
  await expect(sessionWorkspacePath(registry, session('missing', ''))).resolves.toBe('.')
  await expect(sessionWorkspacePath(registry, session('missing'))).resolves.toBe('.')
  await expect(sessionWorkspacePath(undefined, undefined)).resolves.toBe('.')
})

it('rejects unsafe identities, overlapping roots, non-directory workspaces, and duplicate branches', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  await expect(registry.create({ branchId: '../escape', sessionId: 's', logicalRoot: root })).rejects.toThrow('invalid workspace branch id')
  await expect(registry.create({ branchId: 'empty-session', sessionId: ' ', logicalRoot: root })).rejects.toThrow('session id')
  await expect(registry.create({ branchId: 'nul-session', sessionId: 'bad\0session', logicalRoot: root })).rejects.toThrow('session id')
  await expect(registry.create({ branchId: 'relative-root', sessionId: 's', logicalRoot: 'relative' })).rejects.toThrow('absolute')
  const store = await createCheckpointStore({ storePath })
  expect(() => createBranchViewRegistry({ viewsRoot: 'relative', store })).toThrow('views root must be absolute')
  await expect(registry.create({ branchId: 'overlap', sessionId: 's', logicalRoot: root })).resolves.toMatchObject({ branchId: 'overlap' })
  const overlapping = createBranchViewRegistry({ viewsRoot: join(root, 'inside'), store: await createCheckpointStore({ storePath: join(root, '..', 'store-inside') }) })
  await expect(overlapping.create({ branchId: 'overlap-source', sessionId: 's', logicalRoot: root })).rejects.toThrow('must be separate')
  await expect(registry.create({ branchId: 'overlap', sessionId: 'other', logicalRoot: root })).rejects.toThrow()
  await writeFile(join(root, 'not-directory'), 'file')
  await expect(registry.create({ branchId: 'file-root', sessionId: 's', logicalRoot: join(root, 'not-directory') })).rejects.toThrow('directory')
  await expect(registry.create({ branchId: 'bad-view-root', sessionId: 's', logicalRoot: root })).resolves.toBeDefined()
  await expect(createBranchViewRegistry({ viewsRoot: join(root, 'not-directory', 'nested'), store }).create({ branchId: 'blocked-parent', sessionId: 's', logicalRoot: root })).rejects.toThrow()
})

it('preserves symlinks during initial copies when the host permits creating them', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  try {
    await symlink('source.txt', join(root, 'relative-link'))
  } catch { return }
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const branch = await registry.create({ branchId: 'symlink-branch', sessionId: 's', logicalRoot: root })
  expect(await readFile(join(branch.physicalRoot, 'relative-link'), 'utf8')).toBe('base')
})

it('rejects external symlinks and rebases absolute links that stay inside a branch', async () => {
  const { root, viewsRoot, storePath, parent } = await fixture()
  const outside = join(parent, 'outside.txt')
  const externalLink = join(root, 'external-link')
  await writeFile(outside, 'outside')
  try {
    await symlink(outside, externalLink, 'file')
  } catch { return }
  expect(await hasExternalWorkspaceSymlink(root)).toBe(true)
  const store = await createCheckpointStore({ storePath })
  const registry = createBranchViewRegistry({ viewsRoot, store })
  await expect(registry.create({ branchId: 'external-link', sessionId: 's', logicalRoot: root }))
    .rejects.toThrow('symlink escapes its root')
  await rm(externalLink)
  await symlink(join(root, 'source.txt'), externalLink, 'file')
  expect(await hasExternalWorkspaceSymlink(root)).toBe(false)
  const branch = await registry.create({ branchId: 'internal-absolute-link', sessionId: 's', logicalRoot: root })
  expect(await readlink(join(branch.physicalRoot, 'external-link'))).toBe(join(branch.physicalRoot, 'source.txt'))
  await writeFile(join(branch.physicalRoot, 'source.txt'), 'branch only')
  expect(await readFile(join(branch.physicalRoot, 'external-link'), 'utf8')).toBe('branch only')
  expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('base')
})

it('audits contained and escaping symlinks without following VCS or excluded dependency entries', async () => {
  const root = join(tmpdir(), 'workspace-audit-root')
  const inside = join(root, 'inside')
  const outside = join(tmpdir(), 'outside-target')
  const child = (name: string, kind: 'directory' | 'symlink' | 'file') => ({
    name,
    isDirectory: () => kind === 'directory',
    isSymbolicLink: () => kind === 'symlink',
  } as never)
  let escaping = false
  const files: WorkspaceSymlinkAuditOperations = {
    readdir: async path => path === root
      ? [child('.git', 'directory'), child('node_modules', 'symlink'), child('nested', 'directory'), child('inside-link', 'symlink'), child('relative-link', 'symlink'), ...(escaping ? [child('outside-link', 'symlink')] : [])]
      : path === join(root, '.git') ? [child('ignored-link', 'symlink')] : [],
    readlink: async path => path.endsWith('outside-link') ? outside : path.endsWith('relative-link') ? 'inside' : inside,
    realpath: async path => path,
  }
  await expect(assertWorkspaceSymlinksContained(root, files)).resolves.toBeUndefined()
  expect(await hasExternalWorkspaceSymlink(root, files)).toBe(false)
  escaping = true
  await expect(assertWorkspaceSymlinksContained(root, files)).rejects.toThrow('symlink escapes its root')
  expect(await hasExternalWorkspaceSymlink(root, files)).toBe(true)
  const failingFiles = { ...files, readdir: async () => { throw new Error('permission denied') } }
  await expect(hasExternalWorkspaceSymlink(root, failingFiles)).rejects.toThrow('permission denied')
})

it('cleans the staging directory after a failed initial copy and rejects corrupt registry metadata', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  await expect(registry.create({ branchId: 'bad-copy', sessionId: 's', logicalRoot: join(root, 'source.txt') })).rejects.toThrow('directory')
  expect((await readdir(viewsRoot)).filter(name => name.startsWith('.bad-copy.'))).toEqual([])
  const branch = await registry.create({ branchId: 'corrupt', sessionId: 's', logicalRoot: root })
  const metadataPath = join(viewsRoot, 'corrupt', 'view.json')
  await writeFile(metadataPath, 'null')
  await expect(registry.get('corrupt')).rejects.toThrow('invalid workspace branch view')
  await writeFile(metadataPath, JSON.stringify({ ...branch, branchId: 'other' }))
  await expect(registry.get('corrupt')).rejects.toThrow('invalid workspace branch view')
  await writeFile(metadataPath, JSON.stringify({ ...branch, physicalRoot: join(root, 'elsewhere') }))
  await expect(registry.get('corrupt')).rejects.toThrow('path mismatch')
  await writeFile(metadataPath, JSON.stringify({ ...branch, logicalRoot: 'relative' }))
  await expect(registry.get('corrupt')).rejects.toThrow('invalid workspace branch view')
  await writeFile(metadataPath, JSON.stringify({ ...branch, sessionId: ' ' }))
  await expect(registry.get('corrupt')).rejects.toThrow('invalid workspace branch view')
  await writeFile(metadataPath, JSON.stringify({ ...branch, baseManifestId: 42 }))
  await expect(registry.get('corrupt')).rejects.toThrow('invalid workspace branch base checkpoint')
  await writeFile(metadataPath, '{')
  await expect(registry.get('corrupt')).rejects.toThrow()
  expect(branch.branchId).toBe('corrupt')
  await rm(metadataPath, { force: true })
  await mkdir(metadataPath)
  await expect(registry.get('corrupt')).rejects.toThrow()
  await rm(metadataPath, { recursive: true, force: true })
  await writeFile(metadataPath, JSON.stringify(branch))
  await rm(branch.physicalRoot, { recursive: true, force: true })
  await writeFile(branch.physicalRoot, 'replacement')
  await expect(registry.get('corrupt')).rejects.toThrow('not a physical directory')
})

it('copies nested files and symlinks, and rejects symlink roots, file roots, and special entries', async () => {
  const { root } = await fixture()
  const info = await stat(root)
  const child = (name: string, kind: 'directory' | 'symlink' | 'file' | 'special') => ({
    name,
    isDirectory: () => kind === 'directory',
    isSymbolicLink: () => kind === 'symlink',
    isFile: () => kind === 'file',
  })
  const copied: string[] = []
  const files: WorkspaceCopyOperations = {
    lstat: async () => info,
    mkdir: async (path) => { copied.push(`mkdir:${path}`) },
    readdir: async path => (path.endsWith('nested') ? [child('child.txt', 'file')] : [
      child('nested', 'directory'), child('link', 'symlink'), child('top.txt', 'file'), child('socket', 'special'),
    ]) as never,
    readlink: async () => '../target',
    symlink: async (_target, path) => { copied.push(`symlink:${path}`) },
    copyFile: async (_source, path) => { copied.push(`file:${path}`) },
    stat: async () => info,
    chmod: async (path) => { copied.push(`chmod:${path}`) },
  }
  // The scan finishes before any write, so an unsupported entry leaves the destination untouched.
  await expect(copyWorkspaceTree('/source', '/destination', files)).rejects.toThrow('unsupported workspace entry')
  expect(copied).toEqual([])
  await copyWorkspaceTree('/source', '/destination', {
    ...files,
    readdir: async path => (path.endsWith('nested') ? [child('child.txt', 'file')] : [
      child('nested', 'directory'), child('link', 'symlink'), child('top.txt', 'file'),
    ]) as never,
  })
  expect(copied.some(item => item.includes('child.txt'))).toBe(true)
  expect(copied.some(item => item.startsWith('symlink:'))).toBe(true)
  await expect(copyWorkspaceTree('/source', '/destination', {
    ...files,
    readdir: async () => [child('file', 'file')] as never,
    lstat: async () => Object.assign(Object.create(info), { isSymbolicLink: () => true }) as Stats,
  })).rejects.toThrow('root must not be a symlink')
  await expect(copyWorkspaceTree('/source', '/destination', {
    ...files,
    lstat: async () => Object.assign(Object.create(info), { isSymbolicLink: () => false, isDirectory: () => false }) as Stats,
  })).rejects.toThrow('root must be a directory')
  const absoluteTargets: string[] = []
  await copyWorkspaceTree(root, '/destination', {
    ...files,
    readdir: async () => [child('absolute-link', 'symlink')] as never,
    readlink: async () => join(root, 'source.txt'),
    symlink: async (target) => { absoluteTargets.push(target) },
  })
  expect(absoluteTargets).toEqual([join('/destination', 'source.txt')])
  await copyWorkspaceTree('/source', '/destination', {
    ...files,
    readdir: async path => path.endsWith('nested') ? [child('child.txt', 'file')] as never : [child('file', 'file')] as never,
  })
  expect(copied.some(item => item.startsWith('chmod:'))).toBe(true)
  expect(await lstat(root)).toBeDefined()
})

it('cleans an exclusively reserved branch after a publication failure', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  await expect(materializeBranchView({ viewsRoot, store: await createCheckpointStore({ storePath }) }, {
    branchId: 'publish-failure', sessionId: 's', logicalRoot: root,
  }, { publishWorkspace: async () => { throw new Error('publish failed') } })).rejects.toThrow('publish failed')
  expect(await registry.get('publish-failure')).toBeUndefined()
  expect((await readdir(viewsRoot)).filter(name => name.includes('publish-failure'))).toEqual([])
})

it('reports a view that is being deleted as absent', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const files: BranchViewRegistryOperations = {
    lstat: async path => await lstat(path),
    readFile: async (path, encoding) => await readFile(path, encoding),
    rm: async (path, options) => { await rm(path, options) },
  }
  const { physicalRoot } = await createBranchViewRegistry({ viewsRoot, store }).create({ branchId: 'going', sessionId: 's', logicalRoot: root })
  const half = Promise.withResolvers<true>()
  const finish = Promise.withResolvers<true>()
  const registry = createBranchViewRegistry({ viewsRoot, store }, {
    ...files,
    rm: async (path, options) => {
      await rm(physicalRoot, { recursive: true })
      half.resolve(true)
      await finish.promise
      await rm(path, options)
    },
  })
  // This read finds the metadata, and the workspace is gone when it looks.
  const reading = Promise.withResolvers<true>()
  const late = createBranchViewRegistry({ viewsRoot, store }, {
    ...files,
    lstat: async (path) => {
      if (path === physicalRoot) await reading.promise
      return await lstat(path)
    },
  }).get('going')
  const dropped = registry.drop('going')
  await half.promise
  expect(await registry.get('going')).toBeUndefined()
  finish.resolve(true)
  await dropped
  reading.resolve(true)
  expect(await late).toBeUndefined()
})

it('still fails for a view whose workspace is missing without a delete', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const registry = createBranchViewRegistry({ viewsRoot, store: await createCheckpointStore({ storePath }) })
  const { physicalRoot } = await registry.create({ branchId: 'broken', sessionId: 's', logicalRoot: root })
  await rm(physicalRoot, { recursive: true })
  await expect(registry.get('broken')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('validates canonical paths, destination conflicts, and registry race protections', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const absolute = createBranchViewRegistry({ viewsRoot, store })
  expect(isAbsoluteWorkspacePath(root)).toBe(true)
  expect(isAbsoluteWorkspacePath('relative', () => false)).toBe(false)
  expect(isAbsoluteWorkspacePath('C:\\workspace', () => false)).toBe(true)
  const missingPath = join(tmpdir(), 'missing-branch-root', 'view')
  const canonicalBase = join(tmpdir(), 'canonical-branch-root')
  await expect(canonicalPotentialBranchPath(missingPath, async (path) => {
    if (path === tmpdir()) return canonicalBase
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  })).resolves.toBe(join(canonicalBase, 'missing-branch-root', 'view'))
  await expect(canonicalPotentialBranchPath(missingPath, async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) })).rejects.toThrow('denied')
  await expect(materializeBranchView({ viewsRoot: 'relative', store }, { branchId: 'relative-views', sessionId: 's', logicalRoot: root })).rejects.toThrow('must be absolute')
  await expect(absolute.create({ branchId: 'file-parent', sessionId: 's', logicalRoot: root })).resolves.toBeDefined()
  await expect(createBranchViewRegistry({ viewsRoot: join(root, 'source-views'), store }).create({ branchId: 'overlap-view', sessionId: 's', logicalRoot: root })).rejects.toThrow('must be separate')
  const checkpoint = await store.capture({ roots: [root], branchId: 'b', sessionId: 's' })
  const conflictStore = {
    ...store,
    get: async () => ({ roots: [{ root }] }),
    restore: async () => ({ conflicts: [{}] }),
  }
  await expect(materializeBranchView({ viewsRoot, store: conflictStore }, { branchId: 'restore-conflict', sessionId: 's', logicalRoot: root, manifestId: checkpoint.id })).rejects.toThrow('destination was not empty')
  const invalidStore = { ...conflictStore, get: async () => ({ roots: [{ root }, { root }] }) }
  await expect(materializeBranchView({ viewsRoot, store: invalidStore }, {
    branchId: 'multiple-roots', sessionId: 's', logicalRoot: root, manifestId: checkpoint.id,
  })).rejects.toThrow('exactly one root')
  const valid = await absolute.create({ branchId: 'race', sessionId: 's', logicalRoot: root })
  let lstatCalls = 0
  const operations: BranchViewRegistryOperations = {
    readFile: async (path, encoding) => await readFile(path, encoding),
    lstat: async (path) => {
      const value = await lstat(path)
      if (path === join(viewsRoot, 'race') && lstatCalls++ >= 1) return Object.assign(Object.create(value), {
        isSymbolicLink: () => false,
        isDirectory: () => false,
      }) as Stats
      return value
    },
    rm: async (path, options) => { await rm(path, options) },
  }
  const raceRegistry = createBranchViewRegistry({ viewsRoot, store }, operations)
  await expect(raceRegistry.drop('race')).rejects.toThrow('refusing to remove')
  expect(await absolute.get('race')).toEqual(valid)
})

it('drops only views absent from durable session metadata and releases their manifests', async () => {
  const { root, viewsRoot, storePath } = await fixture()
  const store = await createCheckpointStore({ storePath })
  const registry = createBranchViewRegistry({ viewsRoot, store })
  const alive = await registry.create({ branchId: 'alive', sessionId: 'alive', logicalRoot: root })
  const deadA = await registry.create({ branchId: 'dead-a', sessionId: 'dead-a', logicalRoot: root })
  const deadB = await registry.create({ branchId: 'dead-b', sessionId: 'dead-b', logicalRoot: root })
  await store.capture({ roots: [alive.physicalRoot], branchId: 'alive', sessionId: 'alive' })
  await store.capture({ roots: [deadA.physicalRoot], branchId: 'dead-a', sessionId: 'dead-a' })
  await store.capture({ roots: [deadB.physicalRoot], branchId: 'dead-b', sessionId: 'dead-b' })

  await expect(registry.scanAndDropOrphans(sessionId => sessionId === 'alive'))
    .resolves.toEqual(['dead-a', 'dead-b'])
  await expect(registry.get('alive')).resolves.toEqual(alive)
  await expect(registry.get('dead-a')).resolves.toBeUndefined()
  await expect(registry.get('dead-b')).resolves.toBeUndefined()
  await expect(store.list('alive')).resolves.toHaveLength(1)
  await expect(store.list('dead-a')).resolves.toEqual([])
  await expect(store.list('dead-b')).resolves.toEqual([])
})
