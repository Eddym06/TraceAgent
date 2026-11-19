import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { copyWorkspaceTree, createSerialLimiter, syncWorkspaceTree, WorkspaceTooLargeError } from '../src/index.ts'
import type { IoLimiter, WorkspaceSyncOperations } from '../src/index.ts'

const temporaryPaths: string[] = []

async function pair(): Promise<{ source: string; destination: string }> {
  const parent = await mkdtemp(join(tmpdir(), 'ta-tree-copy-'))
  temporaryPaths.push(parent)
  const source = join(parent, 'source')
  await mkdir(source)
  return { source, destination: join(parent, 'destination') }
}

async function listing(root: string, base = root): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    const rel = path.slice(base.length + 1).replaceAll('\\', '/')
    if (entry.isDirectory()) out.push(`${rel}/`, ...await listing(path, base))
    else out.push(rel)
  }
  return out.sort()
}

/** A limiter that records the highest number of simultaneously running tasks. */
function measuringLimiter(width: number): IoLimiter & { peak: () => number } {
  let running = 0
  let peak = 0
  const waiting: Array<() => void> = []
  return {
    peak: () => peak,
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (running >= width) await new Promise<void>(resolve => waiting.push(resolve))
      running += 1
      peak = Math.max(peak, running)
      try { return await task() } finally {
        running -= 1
        waiting.shift()?.()
      }
    },
  }
}

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })))
})

it('omits model assets and refuses to delete protected assets in a legacy spare', async () => {
  const { source, destination } = await pair()
  await mkdir(join(source, 'nested'))
  await writeFile(join(source, 'nested', 'code.ts'), 'code')
  await writeFile(join(source, 'nested', 'weights.pt'), 'model')
  await writeFile(join(source, 'nested', 'large.dat'), 'x')
  await truncate(join(source, 'nested', 'large.dat'), 32 * 1024 * 1024 + 1)
  const record = await copyWorkspaceTree(source, destination)
  expect(await listing(destination)).toEqual(['nested/', 'nested/code.ts'])
  await writeFile(join(destination, 'nested', 'weights.pt'), 'legacy model')
  await rm(join(source, 'nested'), { recursive: true })
  await expect(syncWorkspaceTree(source, destination, record)).rejects.toThrow(/protected assets/)
  expect(await readFile(join(destination, 'nested', 'weights.pt'), 'utf8')).toBe('legacy model')
})

it('preserves an oversized file inside a legacy spare when its parent disappears', async () => {
  const { source, destination } = await pair()
  await mkdir(join(source, 'nested'))
  await writeFile(join(source, 'nested', 'code.ts'), 'code')
  const record = await copyWorkspaceTree(source, destination)
  await writeFile(join(destination, 'nested', 'large.dat'), 'x')
  await truncate(join(destination, 'nested', 'large.dat'), 32 * 1024 * 1024 + 1)
  await rm(join(source, 'nested'), { recursive: true })
  await expect(syncWorkspaceTree(source, destination, record)).rejects.toThrow(/protected assets/)
  expect((await stat(join(destination, 'nested', 'large.dat'))).size).toBe(32 * 1024 * 1024 + 1)
})

it('copies files, nested directories, and skipped names through a bounded limiter', async () => {
  const { source, destination } = await pair()
  await mkdir(join(source, 'a', 'b'), { recursive: true })
  await mkdir(join(source, 'node_modules', 'dep'), { recursive: true })
  await mkdir(join(source, '.git'))
  await writeFile(join(source, 'a', 'one.txt'), 'one')
  await writeFile(join(source, 'a', 'b', 'two.txt'), 'two')
  await writeFile(join(source, 'node_modules', 'dep', 'index.js'), 'dep')
  await writeFile(join(source, '.git', 'config'), 'git')
  for (let index = 0; index < 40; index += 1) await writeFile(join(source, `file-${index}.txt`), `content ${index}`)
  const limiter = measuringLimiter(4)
  const record = await copyWorkspaceTree(source, destination, undefined, undefined, { limiter })
  expect(limiter.peak()).toBeLessThanOrEqual(4)
  expect(limiter.peak()).toBeGreaterThan(1)
  expect((await listing(destination)).filter(path => !path.startsWith('file-'))).toEqual(['a/', 'a/b/', 'a/b/two.txt', 'a/one.txt'])
  expect(await readFile(join(destination, 'a', 'b', 'two.txt'), 'utf8')).toBe('two')
  expect(record.entries.map(entry => entry.path).filter(path => !path.startsWith('file-'))).toEqual(['a', 'a/b', 'a/b/two.txt', 'a/one.txt'])
  expect(record.entries.find(entry => entry.path === 'a/one.txt')).toMatchObject({ kind: 'file', size: 3 })
})

it('runs one operation at a time when no limiter is given', async () => {
  const limiter = createSerialLimiter()
  const order: number[] = []
  const first = limiter.run(async () => { await new Promise(resolve => setTimeout(resolve, 15)); order.push(1) })
  const failing = limiter.run(async () => { order.push(2); throw new Error('boom') })
  const third = limiter.run(async () => { order.push(3) })
  await first
  await expect(failing).rejects.toThrow('boom')
  await third
  expect(order).toEqual([1, 2, 3])
})

it('stops further work after the first failure and reports it', async () => {
  const { source, destination } = await pair()
  for (let index = 0; index < 20; index += 1) await writeFile(join(source, `f-${index}.txt`), 'x')
  let copies = 0
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm,
    copyFile: async (from, to) => {
      copies += 1
      if (copies === 2) throw new Error('disk full')
      await copyFile(from, to)
    },
  }
  await expect(copyWorkspaceTree(source, destination, files)).rejects.toThrow('disk full')
  expect(copies).toBe(2)
})

it('refuses a workspace larger than the byte limit', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'a.bin'), Buffer.alloc(600))
  await writeFile(join(source, 'b.bin'), Buffer.alloc(600))
  await expect(copyWorkspaceTree(source, destination, undefined, undefined, { maxBytes: 1000 }))
    .rejects.toBeInstanceOf(WorkspaceTooLargeError)
  await expect(copyWorkspaceTree(source, destination, undefined, undefined, { maxBytes: 1200 })).resolves.toBeDefined()
})

it('syncs only what changed, removes what vanished, and replaces entries that changed kind', async () => {
  const { source, destination } = await pair()
  await mkdir(join(source, 'keep'))
  await mkdir(join(source, 'gone', 'deep'), { recursive: true })
  await mkdir(join(source, 'becomes-file'))
  await writeFile(join(source, 'keep', 'same.txt'), 'same')
  await writeFile(join(source, 'keep', 'edited.txt'), 'before')
  await writeFile(join(source, 'gone', 'deep', 'x.txt'), 'x')
  await writeFile(join(source, 'becomes-file', 'inner.txt'), 'inner')
  await writeFile(join(source, 'was-file'), 'plain')
  await writeFile(join(source, 'readonly.txt'), 'locked')
  await chmod(join(source, 'readonly.txt'), 0o444)
  const record = await copyWorkspaceTree(source, destination)

  await writeFile(join(source, 'keep', 'edited.txt'), 'after edit!')
  await rm(join(source, 'gone'), { recursive: true })
  await rm(join(source, 'becomes-file'), { recursive: true })
  await writeFile(join(source, 'becomes-file'), 'now a file')
  await rm(join(source, 'was-file'))
  await mkdir(join(source, 'was-file'))
  await writeFile(join(source, 'was-file', 'child.txt'), 'child')
  await mkdir(join(source, 'fresh', 'sub'), { recursive: true })
  await writeFile(join(source, 'fresh', 'sub', 'new.txt'), 'new')
  await chmod(join(source, 'readonly.txt'), 0o644)
  await writeFile(join(source, 'readonly.txt'), 'unlocked later')
  await chmod(join(source, 'readonly.txt'), 0o444)

  const copied: string[] = []
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm,
    copyFile: async (from, to) => { copied.push(to.slice(destination.length + 1).replaceAll('\\', '/')); await copyFile(from, to) },
  }
  const next = await syncWorkspaceTree(source, destination, record, files)
  expect(copied.sort()).toEqual(['becomes-file', 'fresh/sub/new.txt', 'keep/edited.txt', 'readonly.txt', 'was-file/child.txt'])
  expect(await listing(destination)).toEqual(await listing(source))
  expect(await readFile(join(destination, 'keep', 'edited.txt'), 'utf8')).toBe('after edit!')
  expect(await readFile(join(destination, 'becomes-file'), 'utf8')).toBe('now a file')
  expect(await readFile(join(destination, 'readonly.txt'), 'utf8')).toBe('unlocked later')
  expect(next.entries.map(entry => entry.path)).toEqual((await listing(source)).map(path => path.replace(/\/$/, '')))
  // A second sync with nothing changed copies nothing.
  copied.length = 0
  await syncWorkspaceTree(source, destination, next, files)
  expect(copied).toEqual([])
})

it('re-creates symlinks whose placed target changed and keeps relative ones', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'target.txt'), 'target')
  await symlink('target.txt', join(source, 'relative-link'))
  await symlink(join(source, 'target.txt'), join(source, 'absolute-link'))
  const record = await copyWorkspaceTree(source, destination, undefined, { source, destination })
  expect(await readlink(join(destination, 'absolute-link'))).toBe(join(destination, 'target.txt'))

  const moved = `${destination}-moved`
  temporaryPaths.push(moved)
  await mkdir(moved)
  await rm(moved, { recursive: true })
  const { rename } = await import('node:fs/promises')
  await rename(destination, moved)
  const created: string[] = []
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, stat, chmod, rm, copyFile,
    symlink: async (target, path) => { created.push(path.slice(moved.length + 1)); await symlink(target, path) },
  }
  await syncWorkspaceTree(source, moved, record, files, { source, destination })
  expect(created).toEqual([])
  const final = join(destination, 'final')
  await syncWorkspaceTree(source, moved, record, files, { source, destination: final })
  expect(created).toEqual(['absolute-link'])
  expect(await readlink(join(moved, 'absolute-link'))).toBe(join(final, 'target.txt'))
  expect(await readlink(join(moved, 'relative-link'))).toBe('target.txt')
})

it('rejects roots that are symlinks or files before touching the destination', async () => {
  const { source, destination } = await pair()
  const link = `${source}-link`
  const file = join(source, 'a-file')
  await writeFile(file, 'x')
  await symlink(source, link, 'junction')
  temporaryPaths.push(link)
  await expect(copyWorkspaceTree(link, destination)).rejects.toThrow('must not be a symlink')
  await expect(copyWorkspaceTree(file, destination)).rejects.toThrow('must be a directory')
  await expect(lstat(destination)).rejects.toThrow()
})

it('keeps a record that survives file modification time changes of identical content', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'touch.txt'), 'same bytes')
  const record = await copyWorkspaceTree(source, destination)
  const later = new Date(Date.now() + 60_000)
  await utimes(join(source, 'touch.txt'), later, later)
  const copied: string[] = []
  await syncWorkspaceTree(source, destination, record, {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm,
    copyFile: async (from, to) => { copied.push(to); await copyFile(from, to) },
  })
  expect(copied).toHaveLength(1)
})

it('gives copied files their source modification time when asked, and leaves it to the copy otherwise', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'a.txt'), 'a')
  const stamps = new Date(1_700_000_000_000)
  await utimes(join(source, 'a.txt'), stamps, stamps)
  const calls: Array<[string, number, number]> = []
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm, copyFile,
    utimes: async (path, atime, mtime) => { calls.push([basename(path), atime, mtime]) },
  }
  await copyWorkspaceTree(source, destination, files, undefined, { preserveTimes: true })
  expect(calls).toEqual([['a.txt', 1_700_000_000, 1_700_000_000]])
  calls.length = 0
  await rm(destination, { recursive: true })
  await copyWorkspaceTree(source, destination, files, undefined, { preserveTimes: false })
  expect(calls).toEqual([])
  // A host without `utimes` falls back to whatever the copy kept.
  await rm(destination, { recursive: true })
  const withoutUtimes: WorkspaceSyncOperations = { lstat, mkdir, readdir, readlink, symlink, stat, chmod, rm, copyFile }
  await copyWorkspaceTree(source, destination, withoutUtimes, undefined, { preserveTimes: true })
  expect(await readFile(join(destination, 'a.txt'), 'utf8')).toBe('a')
  // Syncing a changed file restores its time the same way.
  const second = `${destination}-2`
  const record = await copyWorkspaceTree(source, second, files, undefined, { preserveTimes: false })
  temporaryPaths.push(second)
  await writeFile(join(source, 'a.txt'), 'now longer')
  await utimes(join(source, 'a.txt'), stamps, stamps)
  await writeFile(join(source, 'bigger.txt'), 'new file')
  calls.length = 0
  await syncWorkspaceTree(source, second, record, files, undefined, { preserveTimes: true })
  expect(calls.map(call => call[0]).sort()).toEqual(['a.txt', 'bigger.txt'])
})

it('copies without measuring files unless a size cap or time preservation needs them', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'a.txt'), 'a')
  await writeFile(join(source, 'b.txt'), 'bb')
  const statted: string[] = []
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, chmod, rm, copyFile, utimes,
    stat: async (path) => { statted.push(basename(path)); return await stat(path) },
  }
  const record = await copyWorkspaceTree(source, destination, files, undefined, { measureFiles: false, preserveTimes: false })
  expect(statted).toEqual([])
  expect(await readFile(join(destination, 'b.txt'), 'utf8')).toBe('bb')
  expect(record.entries.map(entry => [entry.path, entry.size])).toEqual([['a.txt', undefined], ['b.txt', undefined]])
  await rm(destination, { recursive: true })
  await copyWorkspaceTree(source, destination, files, undefined, { measureFiles: false, preserveTimes: true })
  expect(statted.sort()).toEqual(['a.txt', 'b.txt'])
  statted.length = 0
  await rm(destination, { recursive: true })
  await copyWorkspaceTree(source, destination, files, undefined, { measureFiles: false, preserveTimes: false, maxBytes: 100 })
  expect(statted.sort()).toEqual(['a.txt', 'b.txt'])
  statted.length = 0
  await rm(destination, { recursive: true })
  await copyWorkspaceTree(source, destination, files, undefined, { preserveTimes: false })
  expect(statted.sort()).toEqual(['a.txt', 'b.txt'])
})

it('lets the file copy carry permission bits instead of setting them file by file', async () => {
  const { source, destination } = await pair()
  await writeFile(join(source, 'plain.txt'), 'x')
  await writeFile(join(source, 'locked.txt'), 'y')
  await chmod(join(source, 'locked.txt'), 0o444)
  const chmods: string[] = []
  const files: WorkspaceSyncOperations = {
    lstat, mkdir, readdir, readlink, symlink, stat, rm, copyFile,
    chmod: async (path, mode) => { chmods.push(basename(path)); await chmod(path, mode) },
  }
  await copyWorkspaceTree(source, destination, files, undefined, { preserveTimes: false })
  // Only directories (the root here) get explicit permissions.
  expect(chmods).toEqual([basename(destination)])
  expect(((await stat(join(destination, 'locked.txt'))).mode & 0o222) === 0).toBe(true)
  expect(((await stat(join(destination, 'plain.txt'))).mode & 0o222) === 0).toBe(false)
})
