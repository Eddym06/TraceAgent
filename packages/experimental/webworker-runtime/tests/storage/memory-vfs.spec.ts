/**
 * The identity, timestamp, link, mutation, and durability-sink guarantees
 * MemoryVfs owes its consumers, asserted directly rather than through the
 * `node:fs` bridge.
 *
 * `ta-fs-local` builds a version token from `dev:ino:size:mtimeNs:ctimeNs` and
 * refuses a write whose token moved since it read. Two properties carry that:
 * `ino` identifies the entry at a path, and `mtimeMs` moves on every write. The
 * timestamp cases freeze the clock, because these writes are in memory and two
 * revisions routinely land in the same millisecond — a real-clock test passes
 * whether or not the strict increment exists.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryVfs } from '../../src/storage/memory.ts'
import type { VfsBigIntStats, VfsMutation, VfsMutationSink, VfsStats } from '../../src/storage/types.ts'

const identity = (vfs: MemoryVfs, path: string): bigint =>
  (vfs.statSync(path, { bigint: true }) as VfsBigIntStats).ino

const linkCount = (vfs: MemoryVfs, path: string): bigint =>
  (vfs.statSync(path, { bigint: true }) as VfsBigIntStats).nlink

const modified = (vfs: MemoryVfs, path: string): number => (vfs.statSync(path) as VfsStats).mtimeMs

afterEach(() => { vi.restoreAllMocks() })

describe('entry identity', () => {
  it('distinguishes paths and holds each identity across repeated stats', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/one.txt', 'one')
    vfs.seed('/ta/two.txt', 'two')
    const first = identity(vfs, '/ta/one.txt')
    expect(identity(vfs, '/ta/two.txt')).not.toBe(first)
    expect(identity(vfs, '/ta/one.txt')).toBe(first)
  })

  it('forgets the identities under a directory removed as a subtree', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/skills/git/SKILL.md', '# git\n')
    const before = identity(vfs, '/ta/skills/git/SKILL.md')
    vfs.rmSync('/ta/skills', { recursive: true })
    vfs.seed('/ta/skills/git/SKILL.md', '# git rebuilt\n')
    expect(identity(vfs, '/ta/skills/git/SKILL.md')).not.toBe(before)
  })

  it('moves the source identity when a file replaces another path', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/from.txt', 'moved')
    vfs.seed('/ta/to.txt', 'replaced')
    const [source, destination] = [identity(vfs, '/ta/from.txt'), identity(vfs, '/ta/to.txt')]
    vfs.renameSync('/ta/from.txt', '/ta/to.txt')
    const renamed = identity(vfs, '/ta/to.txt')
    expect(vfs.readFileSync('/ta/to.txt', 'utf8')).toBe('moved')
    expect([renamed === source, renamed === destination]).toEqual([true, false])
  })
})

describe('modification time', () => {
  it('hydrates explicit metadata without confusing timestamps with permission bits', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/restored', 'value', { mode: 0o600, mtimeMs: 1_600_000_000_000 })
    vfs.seedDirectory('/ta/restored-directory', { mode: 0o700, mtimeMs: 1_600_000_000_001 })
    const stats = vfs.statSync('/ta/restored') as VfsStats
    const directory = vfs.statSync('/ta/restored-directory') as VfsStats
    expect([stats.mode & 0o777, stats.mtimeMs]).toEqual([0o600, 1_600_000_000_000])
    expect([directory.mode & 0o777, directory.mtimeMs]).toEqual([0o700, 1_600_000_000_001])
  })

  it('advances on every write even while the clock stands still', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const vfs = new MemoryVfs()
    vfs.seed('/ta/log.jsonl', 'first\n')
    const seeded = modified(vfs, '/ta/log.jsonl')
    vfs.writeFileSync('/ta/log.jsonl', 'second\n')
    const written = modified(vfs, '/ta/log.jsonl')
    vfs.appendFileSync('/ta/log.jsonl', 'third\n')
    const appended = modified(vfs, '/ta/log.jsonl')
    vfs.truncateSync('/ta/log.jsonl', 6)
    const truncated = modified(vfs, '/ta/log.jsonl')
    expect([written > seeded, appended > written, truncated > appended]).toEqual([true, true, true])
    // One millisecond per revision: the increment is the minimum that separates
    // two tokens, not a coarser bump that would skew a real timestamp.
    expect(truncated - seeded).toBe(3)
  })

  it('takes the clock once the clock has passed the entry', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const vfs = new MemoryVfs()
    vfs.seed('/ta/log.jsonl', 'first\n')
    clock.mockReturnValue(1_700_000_005_000)
    vfs.writeFileSync('/ta/log.jsonl', 'second\n')
    expect(modified(vfs, '/ta/log.jsonl')).toBe(1_700_000_005_000)
  })

  it('extends truncation with zero bytes', async () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/file', new Uint8Array([1, 2]))
    vfs.truncateSync('/ta/file', 5)
    expect([...vfs.readFileSync('/ta/file') as Uint8Array]).toEqual([1, 2, 0, 0, 0])
    const handle = vfs.open('/ta/file', 'r+')
    await handle.truncate(7)
    expect([...vfs.readFileSync('/ta/file') as Uint8Array]).toEqual([1, 2, 0, 0, 0, 0, 0])
  })

  it('advances a directory only when its immediate entry set changes', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const vfs = new MemoryVfs()
    vfs.seedDirectory('/ta/workspace')
    const empty = modified(vfs, '/ta/workspace')
    vfs.writeFileSync('/ta/workspace/file.txt', 'one')
    const created = modified(vfs, '/ta/workspace')
    vfs.writeFileSync('/ta/workspace/file.txt', 'two')
    const rewritten = modified(vfs, '/ta/workspace')
    vfs.rmSync('/ta/workspace/file.txt')
    const removed = modified(vfs, '/ta/workspace')
    expect([created > empty, rewritten === created, removed > rewritten]).toEqual([true, true, true])
  })
})

describe('mutation publication', () => {
  it('publishes only committed runtime changes and keeps image seeding silent', () => {
    const vfs = new MemoryVfs()
    const mutations: VfsMutation[] = []
    vfs.subscribe((mutation) => { mutations.push(mutation) })
    vfs.seed('/ta/seeded.txt', 'seeded')
    expect(mutations).toEqual([])
    vfs.writeFileSync('/ta/seeded.txt', 'changed')
    vfs.mkdirSync('/ta/created')
    vfs.chmodSync('/ta/created', 0o700)
    vfs.renameSync('/ta/seeded.txt', '/ta/renamed.txt')
    vfs.rmSync('/ta/created', { recursive: true })
    expect(mutations.map(mutation => ({
      kind: mutation.kind,
      path: mutation.path,
      ...mutation.kind === 'write' ? { entryChanged: mutation.entryChanged } : {},
      ...mutation.kind === 'chmod' ? { mode: mutation.mode } : {},
    }))).toEqual([
      { kind: 'write', path: '/ta/seeded.txt', entryChanged: false },
      { kind: 'mkdir', path: '/ta/created' },
      { kind: 'chmod', path: '/ta/created', mode: 0o700 },
      { kind: 'remove', path: '/ta/seeded.txt' },
      { kind: 'write', path: '/ta/renamed.txt', entryChanged: true },
      { kind: 'remove', path: '/ta/created' },
    ])
    const renamed = mutations[4]
    expect(renamed?.kind === 'write' && new TextDecoder().decode(renamed.bytes)).toBe('changed')
    expect(() => { vfs.writeFileSync('/missing/file', 'no') }).toThrow(/ENOENT/)
    expect(mutations).toHaveLength(6)
  })

  it('contains a faulty observer and lets disposal stop later notifications', () => {
    const vfs = new MemoryVfs()
    vfs.seedDirectory('/ta')
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = vfs.subscribe(() => { throw new Error('observer failed') })
    const seen: string[] = []
    const second = vfs.subscribe((mutation) => { seen.push(mutation.path) })
    vfs.writeFileSync('/ta/one', '1')
    first()
    second()
    vfs.writeFileSync('/ta/two', '2')
    expect(seen).toEqual(['/ta/one'])
    expect(reported).toHaveBeenCalledOnce()
  })

  it('feeds the same complete mutations to a durable sink and live subscribers', async () => {
    const recorded: VfsMutation[] = []
    let flushes = 0
    const sink: VfsMutationSink = {
      record: (mutation) => { recorded.push(mutation) },
      flush: async () => { flushes += 1 },
    }
    const vfs = new MemoryVfs({ sink })
    vfs.seedDirectory('/ta')
    const observed: VfsMutation[] = []
    vfs.subscribe((mutation) => { observed.push(mutation) })
    vfs.writeFileSync('/ta/log', 'a')
    vfs.appendFileSync('/ta/log', 'bc')
    await vfs.flush()
    expect(observed).toEqual(recorded)
    expect(observed[0]).toBe(recorded[0])
    expect(recorded[0]).toMatchObject({ kind: 'write', path: '/ta/log', mode: 0o644, entryChanged: true })
    expect(recorded[1]).toMatchObject({ kind: 'write', path: '/ta/log', mode: 0o644, entryChanged: false, appendedFrom: 1 })
    expect(recorded[1]?.kind === 'write' && new TextDecoder().decode(recorded[1].bytes)).toBe('abc')
    expect(flushes).toBe(1)
  })

  it('publishes descriptor writes at the file identity current path', () => {
    const mutations: VfsMutation[] = []
    const vfs = new MemoryVfs()
    vfs.seed('/ta/source', 'old')
    const descriptor = vfs.openFileSync('/ta/source', 'r+')
    vfs.subscribe((mutation) => { mutations.push(mutation) })
    vfs.renameSync('/ta/source', '/ta/destination')
    mutations.length = 0
    descriptor.write(0, new TextEncoder().encode('new'))
    expect(mutations.map(mutation => mutation.path)).toEqual(['/ta/destination'])
    expect(vfs.readFileSync('/ta/destination', 'utf8')).toBe('new')
    vfs.unlinkSync('/ta/destination')
    mutations.length = 0
    descriptor.write(0, new TextEncoder().encode('detached'))
    expect(mutations).toEqual([])
    expect(new TextDecoder().decode(descriptor.read(0, descriptor.stat().size))).toBe('detached')
  })

  it('reports the path identity through a BigInt file handle stat', async () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/session.lock', '')
    const handle = vfs.open('/ta/session.lock', 'w')
    const held = await handle.stat({ bigint: true }) as VfsBigIntStats
    const current = vfs.statSync('/ta/session.lock', { bigint: true }) as VfsBigIntStats

    expect([held.dev, held.ino]).toEqual([current.dev, current.ino])
    await handle.chmod(0o600)
    expect((vfs.statSync('/ta/session.lock') as VfsStats).mode & 0o777).toBe(0o600)
    await handle.close()
  })

  it('decomposes a directory rename into replayable destination state', () => {
    const recorded: VfsMutation[] = []
    const vfs = new MemoryVfs({
      sink: { record: (mutation) => { recorded.push(mutation) }, flush: () => Promise.resolve() },
    })
    vfs.seedDirectory('/ta/staging/nested', { mode: 0o700 })
    vfs.seed('/ta/staging/nested/file', 'value', { mode: 0o600 })
    vfs.renameSync('/ta/staging', '/ta/published')

    expect(recorded.map(mutation => [mutation.kind, mutation.path])).toEqual([
      ['remove', '/ta/staging'],
      ['mkdir', '/ta/published'],
      ['mkdir', '/ta/published/nested'],
      ['write', '/ta/published/nested/file'],
    ])
    expect(recorded[3]).toMatchObject({ kind: 'write', mode: 0o600, entryChanged: true })
    expect(recorded[3]?.kind === 'write' && new TextDecoder().decode(recorded[3].bytes)).toBe('value')
  })
})

describe('directory rename', () => {
  it('rejects file, non-empty directory, and missing-parent destinations before mutation', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/source/nested/file', 'source')
    vfs.seed('/ta/file', 'destination')
    vfs.seed('/ta/non-empty/child', 'destination')
    const mutations: VfsMutation[] = []
    vfs.subscribe((mutation) => { mutations.push(mutation) })

    expect(() => { vfs.renameSync('/ta/source', '/ta/file') })
      .toThrow(expect.objectContaining({ code: 'ENOTDIR' }))
    expect(() => { vfs.renameSync('/ta/source', '/ta/non-empty') })
      .toThrow(expect.objectContaining({ code: 'ENOTEMPTY' }))
    expect(() => { vfs.renameSync('/ta/source', '/missing/destination') })
      .toThrow(expect.objectContaining({ code: 'ENOENT' }))

    expect(vfs.readFileSync('/ta/source/nested/file', 'utf8')).toBe('source')
    expect(vfs.readFileSync('/ta/file', 'utf8')).toBe('destination')
    expect(vfs.readFileSync('/ta/non-empty/child', 'utf8')).toBe('destination')
    expect(mutations).toEqual([])
  })

  it('replaces an empty directory with the source subtree', () => {
    const vfs = new MemoryVfs()
    vfs.seedDirectory('/ta/source/nested', { mode: 0o700 })
    vfs.seed('/ta/source/nested/file', 'source')
    vfs.seedDirectory('/ta/destination', { mode: 0o711 })

    vfs.renameSync('/ta/source', '/ta/destination')

    expect(vfs.existsSync('/ta/source')).toBe(false)
    expect(vfs.readFileSync('/ta/destination/nested/file', 'utf8')).toBe('source')
    expect((vfs.statSync('/ta/destination') as VfsStats).mode & 0o777).toBe(0o755)
    expect((vfs.statSync('/ta/destination/nested') as VfsStats).mode & 0o777).toBe(0o700)
  })
})

describe('hard links', () => {
  it('shares identity, bytes, and mode until one name is removed', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/session.jsonl', 'committed\n')
    vfs.linkSync('/ta/session.jsonl', '/ta/session-latest.jsonl')
    vfs.linkSync('/ta/session-latest.jsonl', '/ta/session-archive.jsonl')
    expect(identity(vfs, '/ta/session-latest.jsonl')).toBe(identity(vfs, '/ta/session.jsonl'))
    expect(linkCount(vfs, '/ta/session.jsonl')).toBe(3n)
    expect(vfs.readFileSync('/ta/session-latest.jsonl', 'utf8')).toBe('committed\n')
    const changedPaths: string[] = []
    vfs.subscribe((mutation) => { changedPaths.push(mutation.path) })
    vfs.appendFileSync('/ta/session.jsonl', 'appended\n')
    expect(changedPaths).toEqual([
      '/ta/session.jsonl',
      '/ta/session-latest.jsonl',
      '/ta/session-archive.jsonl',
    ])
    expect(vfs.readFileSync('/ta/session.jsonl', 'utf8')).toBe('committed\nappended\n')
    expect(vfs.readFileSync('/ta/session-latest.jsonl', 'utf8')).toBe('committed\nappended\n')
    vfs.chmodSync('/ta/session-latest.jsonl', 0o600)
    expect((vfs.statSync('/ta/session.jsonl') as VfsStats).mode & 0o777).toBe(0o600)
    vfs.unlinkSync('/ta/session-latest.jsonl')
    expect(linkCount(vfs, '/ta/session.jsonl')).toBe(2n)
    vfs.unlinkSync('/ta/session-archive.jsonl')
    expect(linkCount(vfs, '/ta/session.jsonl')).toBe(1n)
    expect(vfs.readFileSync('/ta/session.jsonl', 'utf8')).toBe('committed\nappended\n')
  })

  it('treats rename between names of the same node as a no-op', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/source', 'value')
    vfs.linkSync('/ta/source', '/ta/alias')
    const mutations: VfsMutation[] = []
    vfs.subscribe((mutation) => { mutations.push(mutation) })

    vfs.renameSync('/ta/source', '/ta/alias')

    expect(vfs.readFileSync('/ta/source', 'utf8')).toBe('value')
    expect(vfs.readFileSync('/ta/alias', 'utf8')).toBe('value')
    expect(linkCount(vfs, '/ta/source')).toBe(2n)
    expect(mutations).toEqual([])
  })

  it('retargets linked names through file replacement and directory moves', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/replacement', 'replacement')
    vfs.seed('/ta/target', 'old')
    vfs.linkSync('/ta/target', '/ta/target-alias')
    const replaced = vfs.openFileSync('/ta/target', 'r+')
    vfs.renameSync('/ta/replacement', '/ta/target')
    const mutations: VfsMutation[] = []
    vfs.subscribe((mutation) => { mutations.push(mutation) })

    replaced.write(0, new TextEncoder().encode('changed'))
    expect(mutations.map(mutation => mutation.path)).toEqual(['/ta/target-alias'])
    expect(vfs.readFileSync('/ta/target', 'utf8')).toBe('replacement')
    expect(vfs.readFileSync('/ta/target-alias', 'utf8')).toBe('changed')
    expect(linkCount(vfs, '/ta/target-alias')).toBe(1n)

    vfs.seed('/ta/tree/file', 'tree')
    vfs.linkSync('/ta/tree/file', '/ta/outside')
    const moved = vfs.openFileSync('/ta/tree/file', 'r+')
    vfs.renameSync('/ta/tree', '/ta/moved')
    mutations.length = 0
    moved.write(0, new TextEncoder().encode('moved'))
    expect(mutations.map(mutation => mutation.path)).toEqual(['/ta/outside', '/ta/moved/file'])
    expect(linkCount(vfs, '/ta/moved/file')).toBe(2n)

    vfs.rmSync('/ta/moved', { recursive: true })
    mutations.length = 0
    moved.write(0, new TextEncoder().encode('kept!'))
    expect(mutations.map(mutation => mutation.path)).toEqual(['/ta/outside'])
    expect(vfs.readFileSync('/ta/outside', 'utf8')).toBe('kept!')
    expect(linkCount(vfs, '/ta/outside')).toBe(1n)
  })

  it('rejects renaming a file over an existing directory', () => {
    const vfs = new MemoryVfs()
    vfs.seed('/ta/file', 'value')
    vfs.seedDirectory('/ta/directory')
    expect(() => { vfs.renameSync('/ta/file', '/ta/directory') }).toThrow(expect.objectContaining({ code: 'EISDIR' }))
    expect(vfs.readFileSync('/ta/file', 'utf8')).toBe('value')
    expect(vfs.statSync('/ta/directory').isDirectory()).toBe(true)
  })
})
