import { cp, lstat, mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { captureRoot, captureVerifiedRoot, type CaptureFileSystem, type HashIndex } from '../src/capture.ts'
import { createCheckpointStore } from '../src/index.ts'

const temporaryPaths: string[] = []

async function workspace(): Promise<{ root: string; copy: string; storePath: string }> {
  const parent = await mkdtemp(join(tmpdir(), 'ta-hash-index-'))
  temporaryPaths.push(parent)
  const root = join(parent, 'workspace')
  await mkdir(join(root, 'dir'), { recursive: true })
  await writeFile(join(root, 'a.txt'), 'alpha')
  await writeFile(join(root, 'dir', 'b.txt'), 'bravo')
  return { root, copy: join(parent, 'copy'), storePath: join(parent, 'store') }
}

/** Copy a tree keeping modification times, as a branch view does. */
async function mirror(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, preserveTimestamps: true })
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it('reuses recorded hashes for a mirrored workspace under the same scope', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  const first = await store.capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  await mirror(root, copy)
  // Same size and mtime, different bytes: only a reused hash can still report the old content.
  await writeFile(join(copy, 'a.txt'), 'ALPHA')
  const info = await stat(join(root, 'a.txt'))
  await utimes(join(copy, 'a.txt'), info.atimeMs / 1000, info.mtimeMs / 1000)
  const second = await store.capture({ roots: [copy], branchId: 'two', sessionId: 'two', hashScope: 'scope' })
  expect(second.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('alpha'))
  expect(second.roots[0]?.entries.find(entry => entry.path === 'dir/b.txt')?.hash).toBe(sha('bravo'))
  expect(first.roots[0]?.entries).toHaveLength(3)

  // Without a scope, or under another one, every file is read and the change shows.
  const unscoped = await store.capture({ roots: [copy], branchId: 'three', sessionId: 'three' })
  expect(unscoped.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('ALPHA'))
  const other = await store.capture({ roots: [copy], branchId: 'four', sessionId: 'four', hashScope: 'other-scope' })
  expect(other.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('ALPHA'))
})

it('reads a file again when its size or modification time differ', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  await store.capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  await mirror(root, copy)
  await writeFile(join(copy, 'a.txt'), 'longer alpha')
  const later = new Date(Date.now() + 60_000)
  await utimes(join(copy, 'dir', 'b.txt'), later, later)
  const second = await store.capture({ roots: [copy], branchId: 'two', sessionId: 'two', hashScope: 'scope' })
  expect(second.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('longer alpha'))
  expect(second.roots[0]?.entries.find(entry => entry.path === 'dir/b.txt')?.hash).toBe(sha('bravo'))
})

it('trusts a recorded hash only while its blob is still stored', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  await store.capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  await mirror(root, copy)
  const blob = join(storePath, 'blobs', sha('alpha').slice(0, 2), sha('alpha'))
  await rm(blob)
  const second = await store.capture({ roots: [copy], branchId: 'two', sessionId: 'two', hashScope: 'scope' })
  expect(second.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('alpha'))
  // The file was read again, so its blob is back and the checkpoint is restorable.
  expect((await store.blob(sha('alpha'))).toString()).toBe('alpha')
})

it('loads the index from disk in a new process and ignores unreadable index files', async () => {
  const { root, copy, storePath } = await workspace()
  await (await createCheckpointStore({ storePath })).capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  const indexDirectory = join(storePath, 'hash-index')
  const [file] = await readdir(indexDirectory)
  expect(file).toMatch(/\.json$/)
  await mirror(root, copy)
  await writeFile(join(copy, 'a.txt'), 'ALPHA')
  const info = await stat(join(root, 'a.txt'))
  await utimes(join(copy, 'a.txt'), info.atimeMs / 1000, info.mtimeMs / 1000)
  const reopened = await createCheckpointStore({ storePath })
  const reused = await reopened.capture({ roots: [copy], branchId: 'two', sessionId: 'two', hashScope: 'scope' })
  expect(reused.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('alpha'))
  for (const content of ['{broken', JSON.stringify({ version: 99, files: {} }), JSON.stringify({ version: 1 })]) {
    await writeFile(join(indexDirectory, file as string), content)
    const fresh = await createCheckpointStore({ storePath })
    const manifest = await fresh.capture({ roots: [copy], branchId: 'three', sessionId: 'three', hashScope: 'scope' })
    expect(manifest.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('ALPHA'))
  }
})

it('still captures when the index cannot be written and skips it for multi-root captures', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  await store.capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  const indexDirectory = join(storePath, 'hash-index')
  const [file] = await readdir(indexDirectory)
  await rm(join(indexDirectory, file as string))
  await mkdir(join(indexDirectory, file as string))
  const blocked = await createCheckpointStore({ storePath })
  await expect(blocked.capture({ roots: [root], branchId: 'two', sessionId: 'two', hashScope: 'scope' })).resolves.toBeDefined()
  expect((await lstat(join(indexDirectory, file as string))).isDirectory()).toBe(true)
  await mirror(root, copy)
  const before = await readdir(indexDirectory)
  const multi = await store.capture({ roots: [root, copy], branchId: 'multi', sessionId: 'multi', hashScope: 'multi-scope' })
  expect(multi.roots).toHaveLength(2)
  expect(await readdir(indexDirectory)).toEqual(before)
})

it('reads only files without a known hash and verifies exactly those again', async () => {
  const { root } = await workspace()
  const reads: string[] = []
  const fs: CaptureFileSystem = {
    readdir: async (path, options) => await (await import('node:fs/promises')).readdir(path, options),
    lstat: async path => await lstat(path),
    readlink: async path => await (await import('node:fs/promises')).readlink(path),
    readFile: async (path) => { reads.push(path.slice(root.length + 1).replaceAll('\\', '/')); return await readFile(path) },
  }
  const known = sha('alpha')
  const lookups: string[] = []
  const hashIndex: HashIndex = {
    lookup: async (path) => { lookups.push(path); return path === 'a.txt' ? known : undefined },
  }
  const first = await captureRoot(root, false, fs, undefined, undefined, { hashIndex })
  expect([...first.readPaths as Set<string>]).toEqual(['dir/b.txt'])
  expect(reads).toEqual(['dir/b.txt'])
  expect(first.blobs.has(known)).toBe(false)

  reads.length = 0
  lookups.length = 0
  const verified = await captureVerifiedRoot(root, false, undefined, undefined, undefined, fs, { hashIndex })
  expect(reads).toEqual(['dir/b.txt', 'dir/b.txt'])
  expect(verified.manifest.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(known)

  // A forced path skips the index, so a hit can never hide a file that must be re-read.
  reads.length = 0
  await captureRoot(root, false, fs, undefined, new Set(['a.txt']), { hashIndex })
  expect(reads).toContain('a.txt')
})

it('seeds the index without recording a checkpoint, so a later capture of a mirror skips reading', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  await store.seedHashIndex({ root, hashScope: 'scope' })
  // Seeding takes no lease, so it can never hold up a turn's checkpoint.
  expect(await readdir(join(storePath, 'locks'))).toEqual([])
  expect(await store.list('anything')).toEqual([])
  expect((await store.blob(sha('alpha'))).toString()).toBe('alpha')
  await mirror(root, copy)
  await writeFile(join(copy, 'a.txt'), 'ALPHA')
  const info = await stat(join(root, 'a.txt'))
  await utimes(join(copy, 'a.txt'), info.atimeMs / 1000, info.mtimeMs / 1000)
  const manifest = await store.capture({ roots: [copy], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  expect(manifest.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('alpha'))
  // Seeding again only reads what changed since.
  await writeFile(join(root, 'dir', 'b.txt'), 'bravo, edited')
  await store.seedHashIndex({ root, hashScope: 'scope' })
  expect((await store.blob(sha('bravo, edited'))).toString()).toBe('bravo, edited')
})

it('hands read files to a sink instead of retaining them', async () => {
  const { root } = await workspace()
  const sunk: string[] = []
  const captured = await captureRoot(root, false, undefined, undefined, undefined, {
    sink: async (hash, bytes) => { sunk.push(`${hash.slice(0, 6)}:${bytes.toString()}`) },
  })
  expect(sunk.sort()).toEqual([`${sha('alpha').slice(0, 6)}:alpha`, `${sha('bravo').slice(0, 6)}:bravo`].sort())
  expect(captured.blobs.size).toBe(0)
})

it('derives the files to verify from the previous checkpoint when a scan does not say what it read', async () => {
  const entry = (path: string, hash: string, mtimeMs: number): import('../src/types.ts').ManifestEntry => ({ path, kind: 'file', hash, size: 1, mtimeMs, executable: false, readonly: false })
  const previous = {
    id: 'previous', branchId: 'b', sessionId: 's', capturedAt: 0, captureNodeModules: false,
    roots: [{ root: '/root', generation: 'g', entries: [entry('same', 'h1', 1), entry('edited', 'h2', 1)] }],
  }
  const scan = async () => ({
    manifest: {
      root: '/root',
      generation: 'same-generation',
      entries: [
        entry('same', 'h1', 1),
        entry('edited', 'h3', 1),
        entry('fresh', 'h4', 1),
        { path: 'dir', kind: 'dir' as const, executable: false, readonly: false },
      ],
    },
    blobs: new Map<string, Buffer>(),
  })
  let forced: ReadonlySet<string> | undefined
  const inspect = async (_root: string, _nodeModules?: boolean, _fs?: unknown, _previous?: unknown, forcedPaths?: ReadonlySet<string>) => {
    forced = forcedPaths
    return { root: '/root', generation: 'same-generation', entries: [] }
  }
  await captureVerifiedRoot('/root', false, scan, inspect, previous)
  expect([...(forced ?? [])].sort()).toEqual(['edited', 'fresh'])
})

it('seeds through the limiter it is given instead of the store default', async () => {
  const { root, storePath } = await workspace()
  let storeCalls = 0
  let seedCalls = 0
  const count = (bump: () => void) => ({ run: async <T>(task: () => Promise<T>): Promise<T> => { bump(); return await task() } })
  const store = await createCheckpointStore({ storePath, io: count(() => { storeCalls += 1 }) })
  await store.seedHashIndex({ root, hashScope: 'scope', io: count(() => { seedCalls += 1 }) })
  expect(seedCalls).toBeGreaterThan(0)
  expect(storeCalls).toBe(0)
})

it('treats a missing blob directory as no recorded hash being usable', async () => {
  const { root, copy, storePath } = await workspace()
  const store = await createCheckpointStore({ storePath })
  await store.capture({ roots: [root], branchId: 'one', sessionId: 'one', hashScope: 'scope' })
  await rm(join(storePath, 'blobs'), { recursive: true })
  await mirror(root, copy)
  const manifest = await store.capture({ roots: [copy], branchId: 'two', sessionId: 'two', hashScope: 'scope' })
  expect(manifest.roots[0]?.entries.find(entry => entry.path === 'a.txt')?.hash).toBe(sha('alpha'))
  expect((await store.blob(sha('alpha'))).toString()).toBe('alpha')
})
