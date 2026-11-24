/**
 * The external change timeline against real files: append and read back, the
 * record cap and its stated loss, torn and malformed lines, record validation,
 * and removal together with the journal session directory.
 */

import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createChangeJournal,
  createExternalTimeline,
  EXTERNAL_TIMELINE_DIRECTORY,
  EXTERNAL_TIMELINE_FILE,
  isExternalChangeRecord,
} from '../src/index.ts'
import type { ExternalChangeRecord } from '../src/index.ts'

const homes: string[] = []

afterEach(async () => {
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

async function home(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'ta-ext-timeline-'))
  homes.push(path)
  return path
}

const hash = 'a'.repeat(64)

function record(overrides: Partial<ExternalChangeRecord> = {}): ExternalChangeRecord {
  return { v: 1, at: 1000, kind: 'modified', source: 'watch', path: 'src/a.ts', phase: 'idle', ...overrides }
}

describe('external timeline storage', () => {
  it('creates nothing until the first append and reads an absent timeline as empty', async () => {
    const root = await home()
    const timeline = createExternalTimeline({ root })
    expect(await timeline.read('session-1')).toEqual({ records: [], malformed: 0 })
    await expect(readFile(join(root, 'session-1', EXTERNAL_TIMELINE_DIRECTORY, EXTERNAL_TIMELINE_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('appends records in order and reads every field back', async () => {
    const timeline = createExternalTimeline({ root: await home() })
    const first = record({ kind: 'created', afterHash: hash, size: 12, entry: 'file', turn: 2, tools: ['bash'], phase: 'shell' })
    const second = record({ kind: 'deleted', path: 'old/b.txt', beforeHash: hash })
    const gap: ExternalChangeRecord = { v: 1, at: 1000, kind: 'gap', source: 'watch', phase: 'idle', gap: 'watcher-overflow', reconciled: true }
    expect(await timeline.append('session-1', [first, second])).toEqual({ written: 2, dropped: 0 })
    expect(await timeline.append('session-1', [gap])).toEqual({ written: 1, dropped: 0 })
    expect((await timeline.read('session-1')).records).toEqual([first, second, gap])
  })

  it('keeps sessions apart', async () => {
    const timeline = createExternalTimeline({ root: await home() })
    await timeline.append('session-a', [record({ path: 'a.txt' })])
    await timeline.append('session-b', [record({ path: 'b.txt' })])
    expect((await timeline.read('session-a')).records.map(entry => entry.path)).toEqual(['a.txt'])
    expect((await timeline.read('session-b')).records.map(entry => entry.path)).toEqual(['b.txt'])
  })

  it('serializes concurrent appends and keeps a later append after a failed one', async () => {
    const root = await home()
    let broken = true
    const timeline = createExternalTimeline({
      root,
      files: {
        mkdir: (async (...args: Parameters<typeof mkdir>) => {
          if (broken) throw new Error('read-only volume')
          return await mkdir(...args)
        }) as typeof mkdir,
        readFile,
        appendFile,
      },
    })
    const rejected = timeline.append('session-1', [record({ path: 'lost.txt' })])
    await expect(rejected).rejects.toThrow('read-only volume')
    broken = false
    await Promise.all(Array.from({ length: 20 }, (_, index) => timeline.append('session-1', [record({ path: `f${index}.txt`, at: index })])))
    const paths = (await timeline.read('session-1')).records.map(entry => entry.path)
    expect(paths).toEqual(Array.from({ length: 20 }, (_, index) => `f${index}.txt`))
  })

  it('refuses an unsafe session id before touching the disk', async () => {
    const timeline = createExternalTimeline({ root: await home() })
    await expect(timeline.append('../escape', [record()])).rejects.toThrow('invalid external timeline session id')
    await expect(timeline.read('a/b')).rejects.toThrow('invalid external timeline session id')
  })

  it('drops records that fail validation and says so in the counts', async () => {
    const timeline = createExternalTimeline({ root: await home() })
    const bad = record({ path: '../outside.txt' })
    expect(await timeline.append('session-1', [bad])).toEqual({ written: 0, dropped: 1 })
    expect(await timeline.append('session-1', [bad, record()])).toEqual({ written: 1, dropped: 1 })
  })

  it('rejects a cap too small to hold a record and its loss marker', () => {
    expect(() => createExternalTimeline({ root: 'x', maxRecordsPerSession: 1 })).toThrow('at least 2')
  })
})

describe('the record cap', () => {
  it('ends the timeline with a stated loss instead of silently dropping records', async () => {
    const timeline = createExternalTimeline({ root: await home(), maxRecordsPerSession: 5 })
    const batch = Array.from({ length: 8 }, (_, index) => record({ path: `f${index}.txt` }))
    expect(await timeline.append('session-1', batch)).toEqual({ written: 5, dropped: 3 })
    const records = (await timeline.read('session-1')).records
    expect(records.map(entry => entry.path ?? `gap:${String(entry.gap)}`)).toEqual(['f0.txt', 'f1.txt', 'f2.txt', 'f3.txt', 'gap:timeline-full'])
    expect(await timeline.append('session-1', [record()])).toEqual({ written: 0, dropped: 1 })
  })

  it('counts records already on disk after a restart', async () => {
    const root = await home()
    await createExternalTimeline({ root, maxRecordsPerSession: 4 }).append('session-1', [record({ path: 'a.txt' }), record({ path: 'b.txt' }), record({ path: 'c.txt' })])
    const reopened = createExternalTimeline({ root, maxRecordsPerSession: 4 })
    expect(await reopened.append('session-1', [record({ path: 'd.txt' }), record({ path: 'e.txt' })])).toEqual({ written: 1, dropped: 1 })
    const records = (await reopened.read('session-1')).records
    expect(records.at(-1)).toMatchObject({ kind: 'gap', gap: 'timeline-full' })
  })
})

describe('damaged timeline files', () => {
  it('skips a torn trailing line and appends the next batch on a fresh line', async () => {
    const root = await home()
    const timeline = createExternalTimeline({ root })
    await timeline.append('session-1', [record({ path: 'first.txt' })])
    const file = join(root, 'session-1', EXTERNAL_TIMELINE_DIRECTORY, EXTERNAL_TIMELINE_FILE)
    await appendFile(file, '{"v":1,"at":5,"kind":"mod')
    // A new process appends after the crash.
    await createExternalTimeline({ root }).append('session-1', [record({ path: 'second.txt' })])
    const read = await createExternalTimeline({ root }).read('session-1')
    expect(read.malformed).toBe(1)
    expect(read.records.map(entry => entry.path)).toEqual(['first.txt', 'second.txt'])
  })

  it('counts lines that parse but are not records', async () => {
    const root = await home()
    const timeline = createExternalTimeline({ root })
    await timeline.append('session-1', [record()])
    const file = join(root, 'session-1', EXTERNAL_TIMELINE_DIRECTORY, EXTERNAL_TIMELINE_FILE)
    await appendFile(file, '\n{"v":2,"at":1}\n[1,2]\n"text"\nnull\n')
    expect((await timeline.read('session-1')).malformed).toBe(4)
  })

  it('propagates a read failure other than a missing file', async () => {
    const root = await home()
    const timeline = createExternalTimeline({ root })
    await timeline.append('session-1', [record()])
    // A directory where the file belongs cannot be read as text.
    const file = join(root, 'session-1', EXTERNAL_TIMELINE_DIRECTORY, EXTERNAL_TIMELINE_FILE)
    await rm(file)
    await mkdir(file)
    await expect(timeline.read('session-1')).rejects.toThrow()
  })
})

describe('record validation', () => {
  it('accepts every documented field and rejects each malformed one', () => {
    expect(isExternalChangeRecord(record({ afterHash: hash, beforeHash: hash, size: 0, turn: 1, tools: [], entry: 'symlink', hashSkipped: 'too-large' }))).toBe(true)
    const invalid: Array<Record<string, unknown>> = [
      { v: 2 }, { at: Number.NaN }, { at: 'x' }, { kind: 'rename' }, { source: 'other' }, { phase: 'sleeping' },
      { path: '/abs' }, { path: 'a/../b' }, { path: undefined }, { afterHash: 'short' }, { beforeHash: 5 },
      { size: -1 }, { size: 'big' }, { turn: 0 }, { turn: 1.5 }, { tools: 'bash' }, { tools: [1] },
      { kind: 'gap', path: 'a.txt', gap: 'watcher-overflow' }, { kind: 'gap', path: undefined },
    ]
    for (const overrides of invalid) {
      expect(isExternalChangeRecord({ ...record(), ...overrides }), JSON.stringify(overrides)).toBe(false)
    }
    expect(isExternalChangeRecord(null)).toBe(false)
    expect(isExternalChangeRecord('text')).toBe(false)
  })
})

describe('the journal session directory', () => {
  it('is deleted together with the session it belongs to', async () => {
    const root = await home()
    const journal = await createChangeJournal({ root })
    const timeline = createExternalTimeline({ root: journal.root })
    await timeline.append('session-1', [record()])
    await writeFile(join(root, 'session-1', 'marker.txt'), 'x')
    await journal.removeSession('session-1')
    expect(await timeline.read('session-1')).toEqual({ records: [], malformed: 0 })
  })
})
