import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHANGE_JOURNAL_AFTER_READ_FAILED,
  CHANGE_JOURNAL_AFTER_UNREADABLE,
  CHANGE_JOURNAL_CORRUPT,
  CHANGE_JOURNAL_INTERRUPTED,
  CHANGE_JOURNAL_LIMIT,
  createChangeJournal,
  DEFAULT_MAX_BYTES_PER_SESSION,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES_PER_TURN,
  isSafeJournalPath,
  isUndoable,
  normalizeJournalPath,
  resolveChangeJournalLimits,
  type ChangeJournal,
  type ChangeJournalLimits,
  type PriorFileState,
} from '../src/index.ts'

const temporaryRoots: string[] = []

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function temporaryDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'change-journal-'))
  temporaryRoots.push(root)
  return root
}

async function journal(limits?: ChangeJournalLimits, now?: () => number): Promise<{ root: string; journal: ChangeJournal }> {
  const root = await temporaryDirectory()
  return {
    root,
    journal: await createChangeJournal({ root, ...limits === undefined ? {} : { limits }, ...now === undefined ? {} : { now } }),
  }
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

const text = (value: string): PriorFileState => ({ kind: 'file', bytes: new TextEncoder().encode(value) })

describe('normalizeJournalPath', () => {
  it('converts Windows separators and keeps a plain relative path', () => {
    expect(normalizeJournalPath('src\\nested\\file.ts')).toBe('src/nested/file.ts')
  })

  it.each(['', '/absolute', 'C:/drive', '../escape', 'a/../b', 'a//b', 'a/./b', 'a\0b'])('rejects %j', (path) => {
    expect(() => normalizeJournalPath(path)).toThrow(/invalid change journal path/)
  })

  it.each(['a/\\b', 'a/D:name', 'a/..name'])('judges components of %j by name only', (path) => {
    expect(isSafeJournalPath(path)).toBe(path === 'a/..name')
  })
})

describe('resolveChangeJournalLimits', () => {
  it('applies documented defaults', () => {
    expect(resolveChangeJournalLimits(undefined, 'x')).toEqual({
      maxFileBytes: DEFAULT_MAX_FILE_BYTES,
      maxFilesPerTurn: DEFAULT_MAX_FILES_PER_TURN,
      maxBytesPerSession: DEFAULT_MAX_BYTES_PER_SESSION,
    })
  })

  it.each([
    [{ maxFileBytes: 0 }, /maxFileBytes/],
    [{ maxFileBytes: Number.POSITIVE_INFINITY }, /maxFileBytes/],
    [{ maxFilesPerTurn: 1.5 }, /maxFilesPerTurn/],
    [{ maxBytesPerSession: 0 }, /maxBytesPerSession/],
  ] as const)('rejects %j', (limits, message) => {
    expect(() => resolveChangeJournalLimits(limits, 'x')).toThrow(message)
  })
})

describe('turn journaling', () => {
  it('stores prior bytes, seals after hashes, and reports an undoable turn', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-1', 1, process.cwd())

    await expect(turn.capture('dir/a.txt', { kind: 'file', bytes: new TextEncoder().encode('hello'), mode: 0o644 }))
      .resolves.toEqual({ recorded: true })
    const record = await turn.seal({ read: async () => text('after') })

    expect(record).toMatchObject({
      version: 1,
      sessionId: 'session-1',
      root: process.cwd(),
      turn: 1,
      sealed: true,
      limits: [],
    })
    expect(record.startedAt).toBeTypeOf('number')
    expect(record.sealedAt).toBeTypeOf('number')
    expect(record.entries).toEqual([{
      path: 'dir/a.txt',
      existedBefore: true,
      beforeHash: digest('hello'),
      afterHash: digest('after'),
      mode: 0o644,
      size: 5,
    }])
    expect(isUndoable(record)).toBe(true)
    expect(new TextDecoder().decode(await store.readBlob('session-1', digest('hello')))).toBe('hello')
    expect(await store.list('session-1')).toEqual([record])
    expect(await store.read('session-1', 1)).toEqual(record)
  })

  it('records a new file through seal and keeps absent after state absent', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-2', 3, process.cwd())
    await turn.capture('created.txt', { kind: 'absent' })
    const record = await turn.seal({ read: async () => ({ kind: 'absent' }) })

    expect(record.entries).toEqual([{ path: 'created.txt', existedBefore: false, size: 0 }])
    expect(isUndoable(record)).toBe(true)
  })

  it('keeps the first capture and never reads the file twice', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-3', 1, process.cwd())
    const reader = vi.fn(async () => text('first'))

    expect(await turn.capture('a.txt', reader)).toEqual({ recorded: true })
    expect(await turn.capture('a.txt', async () => text('second'))).toEqual({ recorded: false })
    expect(reader).toHaveBeenCalledTimes(1)
    const record = await turn.seal({ read: async () => text('first') })
    expect(record.entries).toHaveLength(1)
    expect(record.entries[0]?.beforeHash).toBe(digest('first'))
  })

  it('serializes a path across parallel captures', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-4', 1, process.cwd())
    let release: (state: PriorFileState) => void = () => {}
    const reader = vi.fn(() => new Promise<PriorFileState>((resolve) => { release = resolve }))

    const first = turn.capture('parallel.txt', reader)
    const second = await turn.capture('parallel.txt', async () => {
      throw new Error('must not read a captured path')
    })
    expect(second).toEqual({ recorded: false })

    release(text('before'))
    await expect(first).resolves.toEqual({ recorded: true })
    expect(reader).toHaveBeenCalledTimes(1)
  })

  it('records twenty parallel distinct paths', async () => {
    const { journal: store } = await journal({ maxBytesPerSession: 10_000 })
    const turn = await store.begin('session-5', 1, process.cwd())
    await Promise.all(Array.from({ length: 20 }, (_, index) => turn.capture(`f${index}.txt`, async () => text(`value-${index}`))))
    const record = await turn.seal({ read: async path => text(`${path}-after`) })

    expect(record.entries).toHaveLength(20)
    expect(new Set(record.entries.map(entry => entry.path)).size).toBe(20)
    expect(record.limits).toEqual([])
  })

  it('returns the same record for repeated or concurrent seals and rejects later captures', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-6', 1, process.cwd())
    await turn.capture('a.txt', text('a'))

    let release: (state: PriorFileState) => void = () => {}
    const sealing = turn.seal({ read: () => new Promise<PriorFileState>((resolve) => { release = resolve }) })
    await expect(turn.capture('b.txt', text('b'))).rejects.toThrow(/sealing/)
    release(text('a'))
    const sealed = await sealing
    expect(await turn.seal()).toEqual(sealed)
    await expect(turn.capture('c.txt', text('c'))).rejects.toThrow(/sealed/)
  })

  it('shares one concurrent seal result', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-7', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    const [first, second] = await Promise.all([turn.seal({ read: async () => text('a') }), turn.seal({ read: async () => text('a') })])
    expect(first).toEqual(second)
  })

  it('seals an empty turn without a reader', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-8', 1, process.cwd())
    const record = await turn.seal()
    expect(record).toMatchObject({ sealed: true, limits: [], entries: [] })
  })
})

describe('limits and partial turns', () => {
  it('records an oversized file without storing it', async () => {
    const { journal: store } = await journal({ maxFileBytes: 4 })
    const turn = await store.begin('session-limit', 1, process.cwd())
    expect(await turn.capture('big.txt', text('12345'))).toEqual({ recorded: true })
    const record = await turn.seal({ read: async () => text('12345') })

    expect(record.entries).toEqual([{ path: 'big.txt', existedBefore: true, size: 5 }])
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])
    expect(isUndoable(record)).toBe(false)
  })

  it('records a prior state the caller already found too large', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-too-large', 1, process.cwd())
    await turn.capture('huge.txt', { kind: 'too-large', size: 99 })
    const record = await turn.seal({ read: async () => ({ kind: 'too-large', size: 99 }) })
    expect(record.entries).toEqual([{ path: 'huge.txt', existedBefore: true, size: 99 }])
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])
  })

  it('stops at the per-turn file cap', async () => {
    const { journal: store } = await journal({ maxFilesPerTurn: 1 })
    const turn = await store.begin('session-files', 1, process.cwd())
    expect(await turn.capture('a.txt', text('a'))).toEqual({ recorded: true })
    expect(await turn.capture('b.txt', text('b'))).toEqual({ recorded: false })
    expect(turn.limited).toBe(true)
    const record = await turn.seal({ read: async () => text('after') })
    expect(record.entries).toHaveLength(1)
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])
  })

  it('records the same limit once when several captures pass it', async () => {
    const { journal: store } = await journal({ maxFileBytes: 1 })
    const turn = await store.begin('session-repeat-limit', 1, process.cwd())
    await turn.capture('a.txt', text('ab'))
    await turn.capture('b.txt', text('cd'))
    expect(turn.limited).toBe(true)
    expect((await turn.seal({ read: async () => ({ kind: 'absent' }) })).limits).toEqual([CHANGE_JOURNAL_LIMIT])
  })

  it('stops when the session byte cap would be exceeded, including across turns', async () => {
    const { journal: store, root } = await journal({ maxBytesPerSession: 5 })
    const first = await store.begin('session-bytes', 1, process.cwd())
    expect(await first.capture('a.txt', text('abc'))).toEqual({ recorded: true })
    expect(await first.capture('b.txt', text('def'))).toEqual({ recorded: true })
    await first.seal({ read: async () => ({ kind: 'absent' }) })

    const second = await store.begin('session-bytes', 2, process.cwd())
    expect(await second.capture('c.txt', text('ghi'))).toEqual({ recorded: true })
    const record = await second.seal({ read: async () => ({ kind: 'absent' }) })
    expect(record.entries[0]?.beforeHash).toBeUndefined()
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])

    // A fresh journal instance recomputes stored bytes from both turns, including an entry with no blob.
    const reopened = await createChangeJournal({ root, limits: { maxBytesPerSession: 5 } })
    const third = await reopened.begin('session-bytes', 3, process.cwd())
    await expect(third.capture('d.txt', text('d'))).resolves.toEqual({ recorded: true })
  })

  it('marks the turn when sealing has no reader', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-noreader', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    const record = await turn.seal()
    expect(record.limits).toEqual([CHANGE_JOURNAL_AFTER_UNREADABLE])
  })

  it('marks the turn when one after read fails and continues with the rest', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-readfail', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    await turn.capture('b.txt', text('b'))
    const record = await turn.seal({
      read: async (path) => {
        if (path === 'a.txt') throw new Error('unreadable')
        return text('b-after')
      },
    })
    expect(record.limits).toEqual([CHANGE_JOURNAL_AFTER_READ_FAILED])
    expect(record.entries.find(entry => entry.path === 'a.txt')?.afterHash).toBeUndefined()
    expect(record.entries.find(entry => entry.path === 'b.txt')?.afterHash).toBe(digest('b-after'))
  })

  it('marks the turn when the after read exceeds the file cap', async () => {
    const { journal: store } = await journal({ maxFileBytes: 3 })
    const turn = await store.begin('session-afterbig', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    const record = await turn.seal({ read: async () => text('too big') })
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])
    expect(record.entries[0]?.afterHash).toBeUndefined()
  })

  it('skips after reads for entries already limited before sealing', async () => {
    const { journal: store } = await journal({ maxFileBytes: 1 })
    const turn = await store.begin('session-skip', 1, process.cwd())
    await turn.capture('a.txt', text('ab'))
    const reader = vi.fn(async () => text('ab'))
    const record = await turn.seal({ read: reader })
    expect(reader).not.toHaveBeenCalled()
    expect(record.limits).toEqual([CHANGE_JOURNAL_LIMIT])
  })
})

describe('record validation', () => {
  it('treats every malformed record or entry as corrupt', async () => {
    const { journal: store } = await journal()
    const session = 'session-validation'
    const base = { version: 1, sessionId: session, root: '/tmp', startedAt: 1, sealed: true, limits: [], entries: [] }
    const cases: unknown[] = [
      null,
      'text',
      { ...base, version: 2 },
      { ...base, sessionId: 'other' },
      { ...base, root: 1 },
      { ...base, root: '' },
      { ...base, startedAt: '1' },
      { ...base, sealed: 'yes' },
      { ...base, limits: 'x' },
      { ...base, limits: [1] },
      { ...base, entries: 'x' },
      { ...base, entries: [null] },
      { ...base, entries: ['x'] },
      { ...base, entries: [{}] },
      { ...base, entries: [{ path: '../escape', existedBefore: false, size: 0 }] },
      { ...base, entries: [{ path: 'a', existedBefore: 'yes', size: 0 }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: '0' }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: -1 }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: 0, beforeHash: 1 }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: 0, beforeHash: 'bad' }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: 0, afterHash: 1 }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: 0, afterHash: 'bad' }] },
      { ...base, entries: [{ path: 'a', existedBefore: true, size: 0, mode: 'x' }] },
      { ...base, sealedAt: 'x' },
    ]
    const turns = join(store.root, session, 'turns')
    await mkdir(turns, { recursive: true })
    for (const [index, record] of cases.entries()) {
      const turn = index + 1
      const payload = typeof record === 'object' && record !== null ? { ...record, turn } : record
      await writeFile(join(turns, `${turn}.json`), JSON.stringify(payload), 'utf8')
    }
    const infinite = cases.length + 1
    await writeFile(
      join(turns, `${infinite}.json`),
      `{"version":1,"sessionId":"${session}","root":"/tmp","turn":${infinite},"startedAt":1,"sealed":true,"limits":[],"entries":[{"path":"a","existedBefore":true,"size":1e999}]}`,
      'utf8',
    )
    const mismatched = infinite + 1
    await writeFile(join(turns, `${mismatched}.json`), JSON.stringify({ ...base, turn: 999 }), 'utf8')

    const records = await store.list(session)
    expect(records).toHaveLength(cases.length + 2)
    expect(records.every(record => record.limits.includes(CHANGE_JOURNAL_CORRUPT))).toBe(true)
  })

  it('continues after a failed record write', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-writefail', 1, process.cwd())
    const internal = store as unknown as { writeRecord(record: unknown): Promise<void> }
    const original = internal.writeRecord.bind(internal)
    let calls = 0
    internal.writeRecord = async (record) => {
      calls += 1
      if (calls === 1) throw new Error('disk full')
      return original(record)
    }
    await expect(turn.capture('a.txt', text('a'))).rejects.toThrow('disk full')
    internal.writeRecord = original
    await expect(turn.capture('b.txt', text('b'))).resolves.toEqual({ recorded: true })
  })

  it('surfaces a blob read failure other than absence', async () => {
    const { journal: store } = await journal()
    const session = 'session-blobdir'
    await mkdir(join(store.root, session, 'blobs', digest('dirblob')), { recursive: true })
    const turn = await store.begin(session, 1, process.cwd())
    await expect(turn.capture('a.txt', text('dirblob'))).rejects.toThrow()
  })
})

describe('durability and corruption', () => {
  it('resumes an open turn without duplicating entries', async () => {
    const { journal: store } = await journal()
    const first = await store.begin('session-resume', 1, process.cwd())
    await first.capture('a.txt', text('a'))
    expect(await store.list('session-resume')).toMatchObject([{ sealed: false, limits: [], entries: [{ path: 'a.txt' }] }])

    const resumed = await store.begin('session-resume', 1, process.cwd())
    expect(await resumed.capture('a.txt', text('ignored'))).toEqual({ recorded: false })
    expect((await resumed.seal({ read: async () => text('a') })).entries).toHaveLength(1)
  })

  it('rejects a sealed turn, a different root, and invalid identifiers', async () => {
    const { journal: store, root } = await journal()
    const turn = await store.begin('session-reject', 1, root)
    await turn.seal()

    await expect(store.begin('session-reject', 1, root)).rejects.toThrow(/already sealed/)
    await expect(store.begin('session-reject', 2, join(root, 'other'))).resolves.toBeDefined()
    const other = await store.begin('session-reject', 3, root)
    await other.capture('a.txt', { kind: 'absent' })
    await expect(store.begin('session-reject', 3, join(root, 'other'))).rejects.toThrow(/different workspace root/)

    await expect(store.begin('../escape', 1, root)).rejects.toThrow(/invalid change journal session id/)
    await expect(store.begin('session-reject', 0, root)).rejects.toThrow(/positive integer/)
    await expect(store.begin('session-reject', 1.5, root)).rejects.toThrow(/positive integer/)
  })

  it('treats malformed JSON and tampered entries as corrupt records', async () => {
    const { journal: store } = await journal()
    const turns = join(store.root, 'session-corrupt', 'turns')
    await mkdir(turns, { recursive: true })
    await writeFile(join(turns, '1.json'), '{not json')
    await writeFile(join(turns, '2.json'), JSON.stringify({
      version: 1,
      sessionId: 'session-corrupt',
      root: '/tmp',
      turn: 2,
      startedAt: 1,
      sealed: true,
      limits: [],
      entries: [{ path: '../escape', existedBefore: false, size: 0 }],
    }))
    await writeFile(join(turns, '3.json'), JSON.stringify({ version: 2 }))

    const records = await store.list('session-corrupt')
    expect(records.map(record => record.turn)).toEqual([1, 2, 3])
    expect(records.every(record => record.limits.includes(CHANGE_JOURNAL_CORRUPT))).toBe(true)
    expect(await store.read('session-corrupt', 2)).toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT], entries: [] })
    await expect(store.begin('session-corrupt', 1, process.cwd())).rejects.toThrow(/is corrupt/)
  })

  it('reports a turn path that is a directory as corrupt', async () => {
    const { journal: store } = await journal()
    const turns = join(store.root, 'session-kind', 'turns')
    await mkdir(join(turns, '4.json'), { recursive: true })
    await expect(store.read('session-kind', 4)).resolves.toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT] })
  })

  it('ignores unrelated turn entries and reads a missing turn', async () => {
    const { journal: store } = await journal()
    const turns = join(store.root, 'session-filter', 'turns')
    await mkdir(join(turns, '5.json'), { recursive: true })
    await writeFile(join(turns, 'notes.txt'), 'ignored')
    await writeFile(join(turns, '6.json.abc.tmp'), 'ignored')
    expect(await store.list('session-filter')).toEqual([])
    expect(await store.read('session-filter', 7)).toBeUndefined()
    expect(await store.list('session-none')).toEqual([])
  })

  it('surfaces a turn directory that cannot be listed', async () => {
    const { journal: store } = await journal()
    const session = join(store.root, 'session-notdir')
    await mkdir(session, { recursive: true })
    await writeFile(join(session, 'turns'), 'not a directory')
    await expect(store.list('session-notdir')).rejects.toThrow()
  })

  it('repairs a corrupt stored blob and validates blob identifiers', async () => {
    const { journal: store } = await journal()
    const first = await store.begin('session-blob', 1, process.cwd())
    await first.capture('a.txt', text('same'))
    const blob = join(store.root, 'session-blob', 'blobs', digest('same'))
    await writeFile(blob, 'corrupt')

    const second = await store.begin('session-blob', 2, process.cwd())
    await second.capture('a.txt', text('same'))
    expect(new TextDecoder().decode(await store.readBlob('session-blob', digest('same')))).toBe('same')

    await expect(store.readBlob('session-blob', 'not-a-hash')).rejects.toThrow(/invalid change journal blob hash/)
    expect(await store.readBlob('session-blob', digest('absent'))).toBeUndefined()
    await mkdir(join(store.root, 'session-blob', 'blobs', digest('directory')))
    await expect(store.readBlob('session-blob', digest('directory'))).rejects.toThrow()
  })

  it('removes a session and forgets its usage', async () => {
    const { journal: store } = await journal({ maxBytesPerSession: 3 })
    const turn = await store.begin('session-remove', 1, process.cwd())
    await turn.capture('a.txt', text('abc'))
    await turn.seal({ read: async () => ({ kind: 'absent' }) })
    await store.removeSession('session-remove')
    expect(await store.list('session-remove')).toEqual([])

    const again = await store.begin('session-remove', 1, process.cwd())
    expect(await again.capture('a.txt', text('abc'))).toEqual({ recorded: true })
    await expect(store.removeSession('../escape')).rejects.toThrow(/invalid change journal session id/)
  })

  it('purges abandoned temporary files at open', async () => {
    const root = await temporaryDirectory()
    const now = Date.now()
    const old = new Date(now - 2 * 60 * 60 * 1000)
    const session = join(root, 'session-temp')
    await mkdir(join(session, 'turns'), { recursive: true })
    await mkdir(join(session, 'blobs'), { recursive: true })
    await mkdir(join(root, 'session-empty'), { recursive: true })
    const oldTurn = join(session, 'turns', '1.json.old.tmp')
    const oldBlob = join(session, 'blobs', 'old.tmp')
    const fresh = join(session, 'turns', 'fresh.tmp')
    const kept = join(session, 'turns', '1.json')
    await writeFile(oldTurn, 'x')
    await writeFile(oldBlob, 'x')
    await writeFile(fresh, 'x')
    await writeFile(kept, '{}')
    await utimes(oldTurn, old, old)
    await utimes(oldBlob, old, old)
    await writeFile(join(root, 'stray-file'), 'x')

    await createChangeJournal({ root, now: () => now })

    await expect(readFile(oldTurn)).rejects.toThrow()
    await expect(readFile(oldBlob)).rejects.toThrow()
    expect(await readFile(fresh, 'utf8')).toBe('x')
    expect(await readFile(kept, 'utf8')).toBe('{}')
  })

  it('surfaces an unreadable temp directory at open', async () => {
    const root = await temporaryDirectory()
    const session = join(root, 'session-bad')
    await mkdir(session, { recursive: true })
    await writeFile(join(session, 'turns'), 'not a directory')
    await expect(createChangeJournal({ root })).rejects.toThrow()
  })

  it('keeps a valid record after a JSON round trip', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-roundtrip', 9, process.cwd())
    await turn.capture('a.txt', { kind: 'file', bytes: new TextEncoder().encode('a') })
    const record = await turn.seal({ read: async () => ({ kind: 'file', bytes: new TextEncoder().encode('b') }) })
    const reread = await store.read('session-roundtrip', 9)
    expect(reread).toEqual(record)
    expect(reread === undefined ? false : isUndoable(reread)).toBe(true)
  })

  it('renames a record file atomically by leaving no temporary sibling', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-atomic', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    await turn.seal({ read: async () => text('a') })
    const { readdir } = await import('node:fs/promises')
    const files = await readdir(join(store.root, 'session-atomic', 'turns'))
    expect(files).toEqual(['1.json'])
  })

  it('renames a blob atomically by leaving no temporary sibling', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-blob-atomic', 1, process.cwd())
    await turn.capture('a.txt', text('a'))
    const { readdir } = await import('node:fs/promises')
    const files = await readdir(join(store.root, 'session-blob-atomic', 'blobs'))
    expect(files).toEqual([digest('a')])
  })
})

describe('blob rename replacement', () => {
  it('replaces a blob whose bytes do not match its name', async () => {
    const { journal: store } = await journal()
    const session = join(store.root, 'session-replace', 'blobs')
    await mkdir(session, { recursive: true })
    const filename = join(session, digest('real'))
    await writeFile(filename, 'wrong')
    const turn = await store.begin('session-replace', 1, process.cwd())
    await turn.capture('a.txt', text('real'))
    expect(await readFile(join(session, digest('real')), 'utf8')).toBe('real')
  })

  it('keeps an existing blob with the expected bytes', async () => {
    const { journal: store } = await journal()
    const first = await store.begin('session-dedupe', 1, process.cwd())
    await first.capture('a.txt', text('same'))
    const blob = join(store.root, 'session-dedupe', 'blobs', digest('same'))
    const second = await store.begin('session-dedupe', 2, process.cwd())
    expect(await second.capture('a.txt', text('same'))).toEqual({ recorded: true })
    expect(await readFile(blob, 'utf8')).toBe('same')
  })
})

describe('undo marker validation', () => {
  it('rejects a malformed marker before reading the turn', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-marker', 1, process.cwd())
    await turn.capture('a.txt', text('before'))
    await turn.seal({ read: async () => text('after') })

    const invalid: readonly unknown[] = [
      null,
      'all',
      {},
      { at: Number.NaN, mode: 'all' },
      { at: 1, mode: 'nope' },
      { at: 1, mode: 'all', conflicts: [1] },
      { at: 1, mode: 'all', conflicts: ['../escape'] },
    ]
    for (const marker of invalid) {
      await expect(store.markUndone('session-marker', 1, marker as never))
        .rejects.toThrow(/invalid change journal undo marker/)
    }

    expect((await store.read('session-marker', 1))?.undone).toBeUndefined()
  })

  it('names the reason a turn cannot be marked undone', async () => {
    const { root, journal: store } = await journal()
    await expect(store.markUndone('missing-session', 1, { at: 1, mode: 'all' }))
      .rejects.toMatchObject({ reason: 'missing' })

    await mkdir(join(root, 'broken', 'turns'), { recursive: true })
    await writeFile(join(root, 'broken', 'turns', '1.json'), '{')
    await expect(store.markUndone('broken', 1, { at: 1, mode: 'all' }))
      .rejects.toMatchObject({ reason: 'corrupt' })

    const open = await store.begin('open-session', 1, process.cwd())
    await open.capture('a.txt', text('before'))
    await expect(store.markUndone('open-session', 1, { at: 1, mode: 'all' }))
      .rejects.toMatchObject({ reason: 'open' })

    const done = await store.begin('done-session', 1, process.cwd())
    await done.capture('a.txt', text('before'))
    await done.seal({ read: async () => text('after') })
    await store.markUndone('done-session', 1, { at: 1, mode: 'all' })
    await expect(store.markUndone('done-session', 1, { at: 2, mode: 'partial', conflicts: ['a.txt'] }))
      .rejects.toMatchObject({ reason: 'already-undone' })
  })
})

describe('consumed turn records', () => {
  it('treats a malformed undone marker in a stored record as corrupt', async () => {
    const { root, journal: store } = await journal()
    const turn = await store.begin('session-undone', 1, process.cwd())
    await turn.capture('a.txt', text('before'))
    await turn.seal({ read: async () => text('after') })
    const file = join(root, 'session-undone', 'turns', '1.json')
    const record = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>

    await writeFile(file, JSON.stringify({ ...record, undone: { at: 1, mode: 'nope' } }))

    expect(await store.read('session-undone', 1)).toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT] })
  })
})

describe('recorded tool coverage', () => {
  it('treats malformed untracked tools as corrupt', async () => {
    const { root, journal: store } = await journal()
    const turn = await store.begin('session-tools', 1, process.cwd())
    await turn.capture('a.txt', text('before'))
    await turn.seal({ read: async () => text('after') })
    const file = join(root, 'session-tools', 'turns', '1.json')
    const record = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>

    await writeFile(file, JSON.stringify({ ...record, untrackedTools: [1] }))

    expect(await store.read('session-tools', 1)).toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT] })
  })

  it('keeps the names a turn recorded through its handle', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-tools', 1, process.cwd())
    await turn.noteUntracked('bash')
    await turn.noteUntracked('bash')
    await turn.noteUntracked('mcp__fs__write')

    const sealed = await turn.seal({ read: async () => ({ kind: 'absent' }) })

    expect(sealed.untrackedTools).toEqual(['bash', 'mcp__fs__write'])
    expect((await store.read('session-tools', 1))?.untrackedTools).toEqual(['bash', 'mcp__fs__write'])
  })

  it('keeps the coverage gaps passed at seal, once each', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-coverage', 1, process.cwd())

    const sealed = await turn.seal({
      read: async () => ({ kind: 'absent' }),
      coverage: ['external-change-detected', 'external-change-detected', 'unattributed-mutation'],
    })

    expect(sealed.coverage).toEqual(['external-change-detected', 'unattributed-mutation'])
    expect((await store.read('session-coverage', 1))?.coverage).toEqual(['external-change-detected', 'unattributed-mutation'])
  })

  it('leaves coverage out of a record that saw no gap', async () => {
    const { journal: store } = await journal()
    const turn = await store.begin('session-clean', 1, process.cwd())

    const sealed = await turn.seal({ read: async () => ({ kind: 'absent' }), coverage: [] })

    expect(sealed).not.toHaveProperty('coverage')
  })

  it('treats malformed coverage as corrupt', async () => {
    const { root, journal: store } = await journal()
    const turn = await store.begin('session-coverage', 1, process.cwd())
    await turn.seal({ read: async () => text('after') })
    const file = join(root, 'session-coverage', 'turns', '1.json')
    const record = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>

    await writeFile(file, JSON.stringify({ ...record, coverage: [1] }))

    expect(await store.read('session-coverage', 1)).toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT] })
  })
})

describe('interrupted turns', () => {
  it('marks an unsealed turn once and leaves a sealed one alone', async () => {
    const { journal: store } = await journal()
    const open = await store.begin('session-open', 1, process.cwd())
    await open.capture('a.txt', text('before'))
    const sealed = await store.begin('session-sealed', 1, process.cwd())
    await sealed.capture('b.txt', text('before'))
    await sealed.seal({ read: async () => text('after') })

    expect(await store.sweepInterrupted()).toBe(1)
    expect(await store.sweepInterrupted()).toBe(0)

    expect(await store.read('session-open', 1)).toMatchObject({ sealed: false, limits: [CHANGE_JOURNAL_INTERRUPTED] })
    expect(await store.read('session-sealed', 1)).toMatchObject({ sealed: true, limits: [] })
  })

  it('skips a corrupt record and a root that does not exist yet', async () => {
    const { root, journal: store } = await journal()
    const turn = await store.begin('session-corrupt', 1, process.cwd())
    await turn.capture('a.txt', text('before'))
    await writeFile(join(root, 'session-corrupt', 'turns', '1.json'), '{not json')

    expect(await store.sweepInterrupted()).toBe(0)
    expect(await store.read('session-corrupt', 1)).toMatchObject({ limits: [CHANGE_JOURNAL_CORRUPT] })
    expect(await createChangeJournal({ root: join(root, 'absent') }).then(journal => journal.sweepInterrupted()))
      .toBe(0)
  })

  it('ignores a loose file and a directory that is not a session', async () => {
    const { root, journal: store } = await journal()
    await writeFile(join(root, 'loose.txt'), 'x')
    await mkdir(join(root, 'not a session'))

    expect(await store.sweepInterrupted()).toBe(0)
  })

  it('propagates a scan failure that is not an absent root', async () => {
    const { root } = await journal()
    const store = await createChangeJournal({ root })
    await rm(root, { recursive: true, force: true })
    await writeFile(root, 'not a directory')

    await expect(store.sweepInterrupted()).rejects.toThrow()
  })
})
