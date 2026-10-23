/**
 * The restoration timeline: one append-only record per undo or redo, the id that
 * makes a retry idempotent, and the turn markers that name it.
 *
 * A restoration is what makes an undo readable later: the turn keeps the bytes
 * from before the turn, the marker keeps the fact that it was consumed, and the
 * restoration states which state the workspace was put in.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createChangeJournal,
  JournalUndoneError,
  type ChangeJournal,
  type JournalRestorationEntry,
  type JournalRestorationRecord,
} from '../src/index.ts'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function journal(): Promise<{ root: string; journal: ChangeJournal }> {
  const root = await mkdtemp(join(tmpdir(), 'journal-restoration-'))
  roots.push(root)
  return { root, journal: await createChangeJournal({ root, now: () => 1_000 }) }
}

/** One sealed turn in `root`, so a marker has a record to point at. */
async function sealedTurn(instance: ChangeJournal, root: string, turn: number): Promise<void> {
  const handle = await instance.begin('s1', turn, root)
  await handle.capture('a.txt', { kind: 'absent' })
  await handle.seal({ read: async () => ({ kind: 'absent' }) })
}

function restoration(overrides: Partial<JournalRestorationRecord> = {}): JournalRestorationRecord {
  return {
    version: 1,
    id: 'undo-2-1',
    sessionId: 's1',
    root: '/work/app',
    at: 500,
    ofTurn: 2,
    kind: 'undo',
    mode: 'all',
    entries: [{ path: 'a.txt', afterHash: null }, { path: 'b.txt', afterHash: 'a'.repeat(64) }],
    ...overrides,
  }
}

describe('recordRestoration', () => {
  it('keeps one record and reads it back in the session timeline', async () => {
    const { journal: instance } = await journal()
    await instance.recordRestoration(restoration())
    await instance.recordRestoration(restoration({ id: 'undo-1-1', ofTurn: 1, at: 400 }))
    const records = await instance.restorations('s1')
    // Oldest first, whichever order the directory lists them in.
    expect(records.map(record => record.id)).toEqual(['undo-1-1', 'undo-2-1'])
    expect(records[1]?.entries).toEqual([
      { path: 'a.txt', afterHash: null },
      { path: 'b.txt', afterHash: 'a'.repeat(64) },
    ])
  })

  it('returns the stored record when the same id is recorded again', async () => {
    const { journal: instance } = await journal()
    await instance.recordRestoration(restoration())
    const again = await instance.recordRestoration(restoration({ mode: 'partial' }))
    // A retry after a crash between the restore and the undo marker must not
    // rewrite history: the first record wins.
    expect(again.mode).toBe('all')
    expect((await instance.restorations('s1'))).toHaveLength(1)
  })

  it('refuses a record that cannot describe a timeline entry', async () => {
    const { journal: instance } = await journal()
    await expect(instance.recordRestoration(restoration({ id: 'nonsense' })))
      .rejects.toThrow(/invalid change journal restoration/)
    await expect(instance.recordRestoration(restoration({ kind: 'both' as unknown as 'undo' })))
      .rejects.toThrow(/invalid change journal restoration/)
  })

  it.each([
    ['a missing root', { root: '' }],
    ['a non-numeric time', { at: Number.NaN }],
    ['a zero turn', { ofTurn: 0 }],
    ['a fractional turn', { ofTurn: 1.5 }],
    ['an unknown mode', { mode: 'some' as unknown as 'all' }],
    ['entries that are not a list', { entries: 'a.txt' as unknown as JournalRestorationRecord['entries'] }],
    ['an entry that is not an object', { entries: [null as unknown as JournalRestorationEntry] }],
    ['an entry without a path', { entries: [{ afterHash: null } as unknown as JournalRestorationEntry] }],
    ['an entry whose path escapes', { entries: [{ path: '../a.txt', afterHash: null }] }],
    ['an entry whose hash is not a digest', { entries: [{ path: 'a.txt', afterHash: 'short' }] }],
    ['another version', { version: 2 as unknown as 1 }],
  ])('refuses %s', async (_label, patch) => {
    const { journal: instance } = await journal()
    await expect(instance.recordRestoration(restoration(patch)))
      .rejects.toThrow(/invalid change journal restoration/)
  })

  it('breaks a same-instant tie by id and offers an empty timeline for a session with none', async () => {
    const { journal: instance } = await journal()
    expect(await instance.restorations('s1')).toEqual([])
    await instance.recordRestoration(restoration({ id: 'undo-9-1', ofTurn: 9, at: 500 }))
    await instance.recordRestoration(restoration({ id: 'undo-8-1', ofTurn: 8, at: 500 }))
    expect((await instance.restorations('s1')).map(record => record.id)).toEqual(['undo-8-1', 'undo-9-1'])
  })

  it('reports a restoration directory it cannot read', async () => {
    const { root, journal: instance } = await journal()
    // A file where the directory belongs surfaces as ENOTDIR, not as an empty timeline.
    await mkdir(join(root, 's1'), { recursive: true })
    await writeFile(join(root, 's1', 'restorations'), 'not a directory')
    await expect(instance.restorations('s1')).rejects.toThrow()
  })

  it('reports a corrupt turn when a redo clears its marker', async () => {
    const { root, journal: instance } = await journal()
    await mkdir(join(root, 's1', 'turns'), { recursive: true })
    await writeFile(join(root, 's1', 'turns', '3.json'), '{ not json')
    await expect(instance.markRedone('s1', 3)).rejects.toBeInstanceOf(JournalUndoneError)
  })

  it('skips a record another process left unreadable instead of failing the timeline', async () => {
    const { root, journal: instance } = await journal()
    const directory = join(root, 's1', 'restorations')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'undo-3-1.json'), '{ not json')
    // A file another session wrote under this directory names a different session,
    // so it is not this session's timeline entry either.
    await writeFile(join(directory, 'undo-4-1.json'), JSON.stringify({ ...restoration({ id: 'undo-4-1', ofTurn: 4 }), sessionId: 's2' }))
    // A well-named file whose content is not an object, a name that is not a
    // restoration, and a directory cannot be timeline entries.
    await writeFile(join(directory, 'undo-5-1.json'), 'null')
    await writeFile(join(directory, 'notes.txt'), 'ignored')
    await mkdir(join(directory, 'undo-6-1.json'))
    await instance.recordRestoration(restoration())
    expect((await instance.restorations('s1')).map(record => record.id)).toEqual(['undo-2-1'])
  })

  it('writes one file per restoration under the session directory', async () => {
    const { root, journal: instance } = await journal()
    await instance.recordRestoration(restoration())
    const stored = JSON.parse(await readFile(join(root, 's1', 'restorations', 'undo-2-1.json'), 'utf8')) as JournalRestorationRecord
    expect(stored.ofTurn).toBe(2)
    expect(stored.kind).toBe('undo')
  })
})

describe('turn markers and restorations', () => {
  it('keeps the restoration id on the undone marker and clears it on redo', async () => {
    const { journal: instance } = await journal()
    await sealedTurn(instance, '/work/app', 2)
    await instance.recordRestoration(restoration())
    const marked = await instance.markUndone('s1', 2, { at: 900, mode: 'all', restorationId: 'undo-2-1' })
    expect(marked.undone).toEqual({ at: 900, mode: 'all', restorationId: 'undo-2-1' })
    expect((await instance.read('s1', 2))?.undone?.restorationId).toBe('undo-2-1')

    const redone = await instance.markRedone('s1', 2)
    expect(redone.undone).toBeUndefined()
    expect((await instance.read('s1', 2))?.undone).toBeUndefined()
    // The captured bytes are untouched by either marker: the turn stays restorable.
    expect((await instance.read('s1', 2))?.entries).toEqual([
      { path: 'a.txt', existedBefore: false, size: 0 },
    ])
  })

  it('refuses a marker whose restoration id is not a restoration identity', async () => {
    const { journal: instance } = await journal()
    await sealedTurn(instance, '/work/app', 2)
    await expect(instance.markUndone('s1', 2, { at: 900, mode: 'all', restorationId: 'restore' }))
      .rejects.toThrow(/invalid change journal undo marker/)
  })

  it('reports a missing turn when a redo clears a marker that is not there', async () => {
    const { journal: instance } = await journal()
    await expect(instance.markRedone('s1', 4)).rejects.toBeInstanceOf(JournalUndoneError)
  })

  it('reads a turn record written before restorations existed without changing it', async () => {
    const { root, journal: instance } = await journal()
    await sealedTurn(instance, '/work/app', 1)
    // The record an earlier build wrote: an undone marker with no restoration id.
    await instance.markUndone('s1', 1, { at: 700, mode: 'partial', conflicts: ['a.txt'] })
    const stored = JSON.parse(await readFile(join(root, 's1', 'turns', '1.json'), 'utf8')) as Record<string, unknown>
    expect(stored.undone).toEqual({ at: 700, mode: 'partial', conflicts: ['a.txt'] })

    // Reading it back adds nothing: an absent restoration id stays absent.
    const read = await instance.read('s1', 1)
    expect(read?.undone).toEqual({ at: 700, mode: 'partial', conflicts: ['a.txt'] })
    expect(await instance.restorations('s1')).toEqual([])
  })
})
