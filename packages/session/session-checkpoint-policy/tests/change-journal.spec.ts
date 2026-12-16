/**
 * Unit tests for in-place attribution and journal state: open, capture, seal,
 * unattributed mutations, out-of-root paths, and failure degradation.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FsError, FsTargetKey, runWithSuppressedFsMutations } from '@eddym06/traceagent-fs'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { SessionId } from '@eddym06/traceagent-session'
import type { TurnUndoState } from '@eddym06/traceagent-session'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal, ChangeJournalTurn, PriorFileState } from '@eddym06/traceagent-workspace-change-journal'
import {
  CHANGE_JOURNAL_IO,
  EXTERNAL_COVERAGE_INCOMPLETE,
  OUTSIDE_WORKSPACE,
  UNATTRIBUTED_MUTATION,
  createFileSystemStateReader,
  createInPlaceChangeJournal,
  isExcludedJournalPath,
  resolveJournalExclusions,
  readFileState,
  turnUndoState,
} from '../src/change-journal.ts'
import { MCP_NOT_TRACKED, SHELL_NOT_TRACKED, TOOL_NOT_TRACKED } from '../src/untracked-tools.ts'

const temporary: string[] = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

function target(path: string): FsTarget {
  return { targetKey: FsTargetKey(path), displayPath: path }
}

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

function fileState(value: string): PriorFileState {
  return { kind: 'file', bytes: bytes(value) }
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'ta-inplace-journal-'))
  temporary.push(home)
  const root = join(home, 'workspace')
  await mkdir(root)
  const journal = await createChangeJournal({ root: join(home, 'journal') })
  const before = new Map<string, string>()
  const after = new Map<string, string>()
  return { root, journal, before, after, warn: vi.fn<(message: string) => void>() }
}

function tracker(
  journal: ChangeJournal,
  before: Map<string, string>,
  after: Map<string, string>,
  warn: (message: string) => void,
) {
  return createInPlaceChangeJournal({
    journal,
    readPrior: async (subject) => {
      const value = before.get(subject.displayPath)
      return value === undefined ? { kind: 'absent' } : fileState(value)
    },
    readAfter: async (logicalRoot, path) => {
      const value = after.get(join(logicalRoot, ...path.split('/')))
      return value === undefined ? { kind: 'absent' } : fileState(value)
    },
    warn,
  })
}

describe('journal exclusions', () => {
  it('excludes dependency directories and model extensions with configurable overrides', () => {
    expect(isExcludedJournalPath('pkg/node_modules/a.js')).toBe(true)
    expect(isExcludedJournalPath('models/weights.PT')).toBe(true)
    expect(isExcludedJournalPath('model.trama')).toBe(true)
    expect(isExcludedJournalPath('src/main.ts')).toBe(false)
    expect(isExcludedJournalPath('models/weights.pt', { extensions: [] })).toBe(false)
    expect(isExcludedJournalPath('custom/a.txt', { directories: ['custom'] })).toBe(true)
    expect(() => resolveJournalExclusions({ extensions: [''] })).toThrow('extensions')
    expect(() => resolveJournalExclusions({ directories: ['a/b'] })).toThrow('directories')
    expect(resolveJournalExclusions({ extensions: [] }).extensions).toEqual([])
  })

  it('does not read excluded content and persists a non-restorable coverage limit', async () => {
    const f = await fixture()
    const readPrior = vi.fn(async (): Promise<PriorFileState> => fileState('secret model'))
    const journalTracker = createInPlaceChangeJournal({ journal: f.journal, readPrior, readAfter: async () => fileState('after') })
    const session = SessionId('excluded')
    const actor = {}
    await journalTracker.open(session, 1, f.root)
    journalTracker.registerActor(actor, session, true)
    await journalTracker.capture(actor, target(join(f.root, 'weights.pt')), 'write')
    const state = await journalTracker.seal(session, 1)
    expect(readPrior).not.toHaveBeenCalled()
    expect(state?.state).toBe('unavailable')
    expect(state?.reasons).toContain('change-journal-limit')
    const record = await f.journal.read(String(session), 1)
    expect(record?.limits).toContain('change-journal-limit')
    expect(record?.entries[0]?.beforeHash).toBeUndefined()
  })
})

describe('turnUndoState', () => {
  it('reports tracking, partial, and unavailable coverage', () => {
    expect(turnUndoState(3, [])).toEqual({ journalTurn: 3, state: 'tracking' })
    expect(turnUndoState(3, [UNATTRIBUTED_MUTATION, UNATTRIBUTED_MUTATION])).toEqual({
      journalTurn: 3,
      state: 'partial',
      reasons: [UNATTRIBUTED_MUTATION],
    })
    expect(turnUndoState(3, [OUTSIDE_WORKSPACE])).toEqual({
      journalTurn: 3,
      state: 'partial',
      reasons: [OUTSIDE_WORKSPACE],
    })
    expect(turnUndoState(3, ['change-journal-limit', UNATTRIBUTED_MUTATION])).toEqual({
      journalTurn: 3,
      state: 'unavailable',
      reasons: ['change-journal-limit', UNATTRIBUTED_MUTATION],
    })
  })
})

describe('readFileState', () => {
  it('reports absence, non-files, and oversized files without reading content', async () => {
    const reads = vi.fn(async () => bytes('x'))
    const absent = { stat: async () => undefined, readBytes: reads }
    expect(await readFileState(absent, target('/a'), 10)).toEqual({ kind: 'absent' })

    const directory = { stat: async () => ({ type: 'directory' as const, version: 'v' as never }), readBytes: reads }
    expect(await readFileState(directory, target('/a'), 10)).toEqual({ kind: 'too-large', size: 0 })

    const large = { stat: async () => ({ type: 'file' as const, version: 'v' as never, size: 11 }), readBytes: reads }
    expect(await readFileState(large, target('/a'), 10)).toEqual({ kind: 'too-large', size: 11 })
    expect(reads).not.toHaveBeenCalled()
  })

  it('reads a file and translates a size race into too-large', async () => {
    const small = { stat: async () => ({ type: 'file' as const, version: 'v' as never, size: 2 }), readBytes: async () => bytes('ok') }
    expect(await readFileState(small, target('/a'), 10)).toEqual(fileState('ok'))

    const raced = {
      stat: async () => ({ type: 'file' as const, version: 'v' as never, size: 2 }),
      readBytes: async () => { throw new FsError('too large', 'FS_TOO_LARGE') },
    }
    expect(await readFileState(raced, target('/a'), 10)).toEqual({ kind: 'too-large', size: 2 })
  })

  it('treats an unknown size as zero and still reads or reports too-large', async () => {
    const unknown = {
      stat: async () => ({ type: 'file' as const, version: 'v' as never }),
      readBytes: async () => bytes('ok'),
    }
    expect(await readFileState(unknown, target('/a'), 10)).toEqual(fileState('ok'))

    const raced = {
      stat: async () => ({ type: 'file' as const, version: 'v' as never }),
      readBytes: async () => { throw new FsError('too large', 'FS_TOO_LARGE') },
    }
    expect(await readFileState(raced, target('/a'), 10)).toEqual({ kind: 'too-large', size: 0 })
  })

  it('propagates other read failures', async () => {
    const failed = {
      stat: async () => ({ type: 'file' as const, version: 'v' as never, size: 2 }),
      readBytes: async () => { throw new Error('disk offline') },
    }
    await expect(readFileState(failed, target('/a'), 10)).rejects.toThrow('disk offline')
  })
})

describe('capture and seal', () => {
  it('captures the first prior state and seals the after hash', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const path = join(root, 'src', 'a.txt')
    before.set(path, 'old')
    after.set(path, 'new')
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    const states: string[] = []

    const initial = await instance.open(SessionId('s1'), 1, root, (state) => { states.push(state.state) })
    expect(initial).toEqual({ journalTurn: 1, state: 'tracking' })
    expect(instance.isInPlace(SessionId('s1'))).toBe(true)
    instance.registerActor(actor, SessionId('s1'), true)

    await instance.capture(actor, target(path), 'write')
    await instance.capture(actor, target(path), 'write')
    const sealed = await instance.seal(SessionId('s1'), 1)

    expect(sealed).toEqual({ journalTurn: 1, state: 'tracking' })
    expect(instance.isInPlace(SessionId('s1'))).toBe(false)
    const record = await journal.read(SessionId('s1'), 1)
    expect(record?.entries).toHaveLength(1)
    expect(record?.entries[0]).toMatchObject({ path: 'src/a.txt', existedBefore: true, size: 3 })
    expect(new TextDecoder().decode(await journal.readBlob(SessionId('s1'), record!.entries[0]!.beforeHash!))).toBe('old')
    expect(record?.entries[0]?.afterHash).toBeDefined()
    expect(states).toEqual(['tracking'])
  })

  it('attributes parallel mutations to their own sessions', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const rootA = join(root, 'a')
    const rootB = join(root, 'b')
    await mkdir(rootA)
    await mkdir(rootB)
    before.set(join(rootA, 'one.txt'), 'a-before')
    before.set(join(rootB, 'two.txt'), 'b-before')
    const instance = tracker(journal, before, after, warn)
    const actorA = { session: 'a' }
    const actorB = { session: 'b' }

    await Promise.all([instance.open(SessionId('a'), 1, rootA), instance.open(SessionId('b'), 1, rootB)])
    instance.registerActor(actorA, SessionId('a'), true)
    instance.registerActor(actorB, SessionId('b'), true)
    await Promise.all([
      instance.capture(actorA, target(join(rootA, 'one.txt')), 'write'),
      instance.capture(actorB, target(join(rootB, 'two.txt')), 'write'),
    ])
    await instance.seal(SessionId('a'), 1)
    await instance.seal(SessionId('b'), 1)

    expect((await journal.read(SessionId('a'), 1))?.entries.map(entry => entry.path)).toEqual(['one.txt'])
    expect((await journal.read(SessionId('b'), 1))?.entries.map(entry => entry.path)).toEqual(['two.txt'])
  })

  it('marks an open turn partial for an unattributed actor', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const stateUpdates: string[] = []
    const instance = tracker(journal, before, after, warn)
    await instance.open(SessionId('s1'), 1, root, (state) => { stateUpdates.push(state.state) })

    await instance.capture(undefined, target(join(root, 'x.txt')), 'write')
    await instance.capture({ unknown: true }, target(join(root, 'y.txt')), 'write')

    expect(instance.unattributed).toBe(2)
    expect(stateUpdates).toEqual(['partial'])
    expect((await journal.read(SessionId('s1'), 1))?.entries).toEqual([])
  })

  it('ignores actors whose session runs in an isolated copy', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)
    const actor = { isolated: true }
    instance.registerActor(actor, SessionId('isolated'), false)

    await instance.open(SessionId('s1'), 1, root)
    await instance.capture(actor, target(join(root, 'x.txt')), 'write')

    expect(instance.unattributed).toBe(0)
    expect((await journal.read(SessionId('s1'), 1))?.limits).toEqual([])
    expect((await journal.read(SessionId('s1'), 1))?.entries).toEqual([])
  })

  it('marks a mutation outside the root partial without journaling it', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const stateUpdates: string[] = []
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    await instance.open(SessionId('s1'), 1, root, (state) => { stateUpdates.push(state.state) })
    instance.registerActor(actor, SessionId('s1'), true)

    await instance.capture(actor, target(join(root, '..', 'outside.txt')), 'write')
    await instance.capture(actor, target(join(root, '..', 'outside.txt')), 'write')

    expect(stateUpdates).toEqual(['partial'])
    expect((await journal.read(SessionId('s1'), 1))?.entries).toEqual([])
  })

  it('degrades a corrupt turn to unavailable without throwing', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const session = SessionId('corrupt')
    await mkdir(join(journal.root, session, 'turns'), { recursive: true })
    await writeFile(join(journal.root, session, 'turns', '1.json'), '{not json')
    const instance = tracker(journal, before, after, warn)

    const state = await instance.open(session, 1, root)
    expect(state).toEqual({ journalTurn: 1, state: 'unavailable', reasons: ['change-journal-corrupt'] })
    expect(instance.isInPlace(session)).toBe(false)
    expect(warn).toHaveBeenCalled()
    const actor = { tool: 'write' }
    instance.registerActor(actor, session, true)
    await instance.capture(actor, target(join(root, 'x.txt')), 'write')
    expect(instance.unattributed).toBe(1)
  })

  it('degrades an I/O open failure to unavailable and a failed open to an unsealable turn', async () => {
    const { root, before, after, warn } = await fixture()
    const journal: ChangeJournal = {
      root: '/fake',
      begin: async () => { throw new Error('disk unavailable') },
      list: async () => [],
      read: async () => undefined,
      readBlob: async () => undefined,
      storeBlob: async () => '0'.repeat(64),
      markUndone: async () => { throw new Error('not used') },
      removeSession: async () => {},
      sweepInterrupted: async () => 0,
      recordRestoration: async record => record,
      restorations: async () => [],
      markRedone: async () => { throw new Error('not used') },
    }
    const instance = tracker(journal, before, after, warn)
    const unavailable = { journalTurn: 1, state: 'unavailable', reasons: [CHANGE_JOURNAL_IO] }

    expect(await instance.open(SessionId('io'), 1, root)).toEqual(unavailable)
    expect(await instance.seal(SessionId('io'), 1)).toEqual(unavailable)
    expect(warn).toHaveBeenCalled()
  })

  it('reports non-Error failures without assuming an Error shape', async () => {
    const { root, before, after, warn } = await fixture()
    const journal: ChangeJournal = {
      root: '/fake',
      begin: async () => { throw 'offline' },
      list: async () => [],
      read: async () => undefined,
      readBlob: async () => undefined,
      storeBlob: async () => '0'.repeat(64),
      markUndone: async () => { throw new Error('not used') },
      removeSession: async () => {},
      sweepInterrupted: async () => 0,
      recordRestoration: async record => record,
      restorations: async () => [],
      markRedone: async () => { throw new Error('not used') },
    }
    const instance = tracker(journal, before, after, warn)

    expect(await instance.open(SessionId('stringfail'), 1, root)).toEqual({
      journalTurn: 1,
      state: 'unavailable',
      reasons: [CHANGE_JOURNAL_IO],
    })
    expect(warn).toHaveBeenCalledWith('change journal turn 1 could not open: offline')
  })

  it('reports a non-Error seal failure', async () => {
    const { root, before, after, warn } = await fixture()
    const handle = fakeTurn({ seal: async () => { throw 'offline' } })
    const journal = fakeJournal(async () => handle)
    const instance = tracker(journal, before, after, warn)
    await instance.open(SessionId('stringseal'), 1, root)

    expect(await instance.seal(SessionId('stringseal'), 1)).toEqual({
      journalTurn: 1,
      state: 'unavailable',
      reasons: [CHANGE_JOURNAL_IO],
    })
    expect(warn).toHaveBeenCalledWith('change journal turn 1 could not seal: offline')
  })

  it('reports a limit already present when the turn opens', async () => {
    const { root, before, after, warn } = await fixture()
    const handle = fakeTurn({ limited: true })
    const journal = fakeJournal(async () => handle)
    const instance = tracker(journal, before, after, warn)

    expect(await instance.open(SessionId('limited'), 1, root)).toEqual({
      journalTurn: 1,
      state: 'unavailable',
      reasons: ['change-journal-limit'],
    })
  })

  it('reports a capture limit and keeps later captures from re-marking it', async () => {
    const { root, before, after, warn } = await fixture()
    let limited = false
    const handle: ChangeJournalTurn = {
      sessionId: SessionId('limited'),
      turn: 1,
      root: '/fake',
      get limited() { return limited },
      capture: async () => { limited = true; return { recorded: true } },
      noteUntracked: async () => {},
      seal: async () => ({
        version: 1,
        sessionId: SessionId('limited'),
        root: '/fake',
        turn: 1,
        startedAt: 0,
        sealed: true,
        limits: [],
        entries: [],
      }),
    }
    const journal = fakeJournal(async () => handle)
    const stateUpdates: string[] = []
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    await instance.open(SessionId('limited'), 1, root, (state) => { stateUpdates.push(state.state) })
    instance.registerActor(actor, SessionId('limited'), true)

    await instance.capture(actor, target(join(root, 'a.txt')), 'write')
    await instance.capture(actor, target(join(root, 'b.txt')), 'write')

    expect(stateUpdates).toEqual(['unavailable'])
  })

  it('degrades a failing seal to unavailable', async () => {
    const { root, before, after, warn } = await fixture()
    const handle = fakeTurn({ seal: async () => { throw new Error('disk full') } })
    const journal = fakeJournal(async () => handle)
    const stateUpdates: string[] = []
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    await instance.open(SessionId('sealfail'), 1, root, (state) => { stateUpdates.push(state.state) })
    instance.registerActor(actor, SessionId('sealfail'), true)
    await instance.capture(actor, target(join(root, 'a.txt')), 'write')

    expect(await instance.seal(SessionId('sealfail'), 1)).toEqual({
      journalTurn: 1,
      state: 'unavailable',
      reasons: [CHANGE_JOURNAL_IO],
    })
    expect(stateUpdates).toEqual(['unavailable'])
    expect(warn).toHaveBeenCalled()
  })

  it('propagates a capture failure so the mutation stays fail-closed', async () => {
    const { root, before, after, warn } = await fixture()
    const handle = fakeTurn({ capture: async () => { throw new Error('journal disk full') } })
    const journal = fakeJournal(async () => handle)
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    await instance.open(SessionId('capturefail'), 1, root)
    instance.registerActor(actor, SessionId('capturefail'), true)

    await expect(instance.capture(actor, target(join(root, 'a.txt')), 'write')).rejects.toThrow('journal disk full')
  })

  it('captures nothing and reports no gap while an undo restores files', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'undo' }
    await instance.open(SessionId('suppressed'), 1, root)
    instance.registerActor(actor, SessionId('suppressed'), true)

    await runWithSuppressedFsMutations(async () => {
      await instance.capture(actor, target(join(root, 'a.txt')), 'write')
    })
    expect(instance.unattributed).toBe(0)
    expect(await instance.seal(SessionId('suppressed'), 1)).toEqual({ journalTurn: 1, state: 'tracking' })
    expect((await journal.read('suppressed', 1))?.entries).toEqual([])
  })

  it('reuses an open turn, supersedes an older one, and ignores a mismatched seal', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)
    const first = await instance.open(SessionId('reopen'), 1, root)
    expect(await instance.open(SessionId('reopen'), 1, root)).toEqual(first)
    expect(await instance.seal(SessionId('reopen'), 2)).toBeUndefined()

    const second = await instance.open(SessionId('reopen'), 2, root)
    expect(second).toEqual({ journalTurn: 2, state: 'tracking' })
    expect(await instance.seal(SessionId('reopen'), 2)).toEqual({ journalTurn: 2, state: 'tracking' })
    expect(await instance.seal(SessionId('reopen'), 2)).toBeUndefined()
  })

  it('drops attribution and open turns on close', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)
    const actor = { tool: 'write' }
    await instance.open(SessionId('closed'), 1, root)
    instance.registerActor(actor, SessionId('closed'), true)
    instance.close()

    expect(instance.isInPlace(SessionId('closed'))).toBe(false)
    await instance.capture(actor, target(join(root, 'x.txt')), 'write')
    expect(instance.unattributed).toBe(1)
  })
})

describe('tools the journal cannot cover', () => {
  it('marks the turn partial and records the tool name', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const states: TurnUndoState[] = []
    const instance = tracker(journal, before, after, warn)
    await instance.open(SessionId('tools'), 1, root, (state) => { states.push(state) })

    instance.noteUntrackedTool(SessionId('tools'), 'bash', SHELL_NOT_TRACKED)
    instance.noteUntrackedTool(SessionId('tools'), 'bash', SHELL_NOT_TRACKED)

    expect(states.at(-1)).toEqual({
      journalTurn: 1,
      state: 'partial',
      reasons: [SHELL_NOT_TRACKED],
      untrackedTools: ['bash'],
    })
    // A second tool adds its own reason without duplicating the first name.
    instance.noteUntrackedTool(SessionId('tools'), 'mcp__fs__write', MCP_NOT_TRACKED)
    expect(states.at(-1)).toMatchObject({ reasons: [SHELL_NOT_TRACKED, MCP_NOT_TRACKED], untrackedTools: ['bash', 'mcp__fs__write'] })

    expect(await instance.seal(SessionId('tools'), 1)).toMatchObject({ state: 'partial', untrackedTools: ['bash', 'mcp__fs__write'] })
    expect((await journal.read('tools', 1))?.untrackedTools).toEqual(['bash', 'mcp__fs__write'])
    // Tool gaps live in `untrackedTools`; they are not repeated as coverage gaps.
    expect((await journal.read('tools', 1))?.coverage).toBeUndefined()
  })

  it('keeps an external coverage gap in the sealed record', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)
    await instance.open(SessionId('gap'), 1, root)

    instance.noteExternalCoverage(SessionId('gap'))

    expect(await instance.seal(SessionId('gap'), 1)).toMatchObject({ state: 'partial', reasons: [EXTERNAL_COVERAGE_INCOMPLETE] })
    expect((await journal.read('gap', 1))?.coverage).toEqual([EXTERNAL_COVERAGE_INCOMPLETE])
  })

  it('caps the names one turn records', async () => {
    const { root, journal, before, after, warn } = await fixture()
    const states: TurnUndoState[] = []
    const instance = tracker(journal, before, after, warn)
    await instance.open(SessionId('cap'), 1, root, (state) => { states.push(state) })

    for (let index = 0; index < 25; index += 1) {
      instance.noteUntrackedTool(SessionId('cap'), `tool-${index}`, TOOL_NOT_TRACKED)
    }

    expect(states.at(-1)?.untrackedTools).toHaveLength(20)
    expect(states.at(-1)?.untrackedTools?.at(0)).toBe('tool-0')
    // Sealing waits for the queued record writes, so cleanup cannot race them.
    await instance.seal(SessionId('cap'), 1)
  })

  it('ignores a session with no open turn', async () => {
    const { journal, before, after, warn } = await fixture()
    const instance = tracker(journal, before, after, warn)

    instance.noteUntrackedTool(SessionId('absent'), 'bash', SHELL_NOT_TRACKED)

    expect(instance.isInPlace(SessionId('absent'))).toBe(false)
  })

  it('reports a tool name it could not record', async () => {
    const { root, before, after, warn } = await fixture()
    const failing = fakeTurn({ noteUntracked: async () => { throw new Error('disk full') } })
    const instance = tracker(fakeJournal(async () => failing), before, after, warn)
    await instance.open(SessionId('unrecorded'), 1, root)

    instance.noteUntrackedTool(SessionId('unrecorded'), 'bash', SHELL_NOT_TRACKED)

    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith('change journal turn 1 could not record tool bash: disk full')
    })
  })
})

describe('createFileSystemStateReader', () => {
  it('requires the filesystem service', async () => {
    const reader = createFileSystemStateReader(() => undefined, 10)
    await expect(reader.prior(target('/a'))).rejects.toThrow('change journal requires the filesystem service')
    await expect(reader.after('/root', 'a')).rejects.toThrow('change journal requires the filesystem service')
  })

  it('reads the prior and after states through the mounted service', async () => {
    const files = {
      stat: async () => ({ type: 'file' as const, version: 'v' as never, size: 2 }),
      readBytes: async () => bytes('ok'),
      resolve: async (path: string) => target(`/root/${path}`),
    }
    const reader = createFileSystemStateReader(() => files as never, 10)

    expect(await reader.prior(target('/root/a'))).toEqual(fileState('ok'))
    expect(await reader.after('/root', 'a')).toEqual(fileState('ok'))
  })
})

function fakeJournal(begin: () => Promise<ChangeJournalTurn>): ChangeJournal {
  return {
    root: '/fake',
    begin,
    list: async () => [],
    read: async () => undefined,
    readBlob: async () => undefined,
    storeBlob: async () => '0'.repeat(64),
    markUndone: async () => { throw new Error('not used') },
    removeSession: async () => {},
    sweepInterrupted: async () => 0,
    recordRestoration: async record => record,
    restorations: async () => [],
    markRedone: async () => { throw new Error('not used') },
  }
}

function fakeTurn(overrides: Partial<ChangeJournalTurn> & { limited?: boolean }): ChangeJournalTurn {
  return {
    sessionId: SessionId('fake'),
    turn: 1,
    root: '/fake',
    limited: overrides.limited ?? false,
    capture: async () => ({ recorded: true }),
    noteUntracked: async () => {},
    seal: async () => ({
      version: 1,
      sessionId: SessionId('fake'),
      root: '/fake',
      turn: 1,
      startedAt: 0,
      sealed: true,
      limits: [],
      entries: [],
    }),
    ...overrides,
  }
}
