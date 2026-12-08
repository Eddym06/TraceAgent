/**
 * How the in-place tracker reacts to external change records: which records
 * mark a turn partial, which are ignored, how late shell-comparison captures
 * are matched, and how undo annotates a conflict (or leaves it alone when the
 * timeline cannot be read).
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { FsTargetKey } from '@eddym06/traceagent-fs'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { SessionId } from '@eddym06/traceagent-session'
import type { TurnUndoState } from '@eddym06/traceagent-session'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal, ExternalChangeRecord, JournalTurnRecord } from '@eddym06/traceagent-workspace-change-journal'
import { EXTERNAL_CHANGE_DURING_TURN, EXTERNAL_COVERAGE_INCOMPLETE, createInPlaceChangeJournal } from '../src/change-journal.ts'
import { FILESYSTEM_IGNORES_CASE, pathKey } from '../src/path-key.ts'
import { createWorkspaceUndo, externalKey } from '../src/undo.ts'

const SESSION = SessionId('marks-session')
const homes: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

function record(overrides: Partial<ExternalChangeRecord> = {}): ExternalChangeRecord {
  return { v: 1, at: 10, kind: 'modified', source: 'watch', path: 'src/a.ts', phase: 'idle', ...overrides }
}

function gap(overrides: Partial<ExternalChangeRecord> = {}): ExternalChangeRecord {
  return { v: 1, at: 10, kind: 'gap', source: 'watch', phase: 'idle', gap: 'watcher-overflow', ...overrides }
}

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'ta-marks-'))
  homes.push(home)
  const root = join(home, 'workspace')
  await mkdir(root)
  const journal = await createChangeJournal({ root: join(home, 'journal') })
  const sealed: JournalTurnRecord[] = []
  const warn = vi.fn<(message: string) => void>()
  const states: TurnUndoState[] = []
  const tracker = createInPlaceChangeJournal({
    journal,
    readPrior: async () => ({ kind: 'absent' }),
    readAfter: async () => ({ kind: 'absent' }),
    onSealed: (_session, entry) => { sealed.push(entry) },
    warn,
  })
  await tracker.open(SESSION, 1, root, (state) => { states.push(state) })
  const target = (name: string): FsTarget => ({ targetKey: FsTargetKey(join(root, name)), displayPath: join(root, name) })
  return { root, journal, tracker, sealed, warn, states, target, home }
}

describe('external records and an open turn', () => {
  it('marks the turn when the watcher reports a path the turn already journaled outside a command', async () => {
    const { tracker, target, states } = await rig()
    const actor = {}
    tracker.registerActor(actor, SESSION, true)
    await tracker.capture(actor, target('src/a.ts'), 'write')
    tracker.noteExternalRecord(SESSION, record())
    expect(states.at(-1)).toMatchObject({ state: 'partial', reasons: [EXTERNAL_CHANGE_DURING_TURN] })
  })

  // Two spellings name one file only where the filesystem ignores case, which is
  // the rule `pathKey` encodes by default.
  it.skipIf(!FILESYSTEM_IGNORES_CASE)('marks the turn at seal when the shell comparison journals the path after the watcher reported it', async () => {
    const { tracker, states } = await rig()
    tracker.noteExternalRecord(SESSION, record({ path: 'late.txt', phase: 'tool' }))
    expect(states).toEqual([])
    await tracker.captureExternal(SESSION, 'LATE.txt', { kind: 'absent' })
    const state = await tracker.seal(SESSION, 1)
    expect(state?.reasons).toContain(EXTERNAL_CHANGE_DURING_TURN)
  })

  it('does not mark the turn for a path it never journaled or for a change made during a shell command', async () => {
    const { tracker, states } = await rig()
    tracker.noteExternalRecord(SESSION, record({ path: 'untouched.txt' }))
    await tracker.captureExternal(SESSION, 'by-shell.txt', { kind: 'absent' })
    tracker.noteExternalRecord(SESSION, record({ path: 'by-shell.txt', phase: 'shell' }))
    expect(states.every(state => !(state.reasons ?? []).includes(EXTERNAL_CHANGE_DURING_TURN))).toBe(true)
    const sealed = await tracker.seal(SESSION, 1)
    expect(sealed?.reasons ?? []).not.toContain(EXTERNAL_CHANGE_DURING_TURN)
  })

  it('marks incomplete coverage for a gap that verification did not recover, and for a failed watcher or root', async () => {
    const { tracker, states } = await rig()
    tracker.noteExternalRecord(SESSION, gap({ reconciled: true }))
    expect(states).toEqual([])
    tracker.noteExternalRecord(SESSION, gap())
    expect(states).toEqual([])
    tracker.noteExternalRecord(SESSION, gap({ gap: 'reconcile-incomplete', reconciled: false }))
    expect(states.at(-1)).toMatchObject({ state: 'partial', reasons: [EXTERNAL_COVERAGE_INCOMPLETE] })
    tracker.noteExternalRecord(SESSION, gap({ gap: 'watcher-failed' }))
    tracker.noteExternalRecord(SESSION, gap({ gap: 'root-unavailable' }))
    expect(states.length).toBe(1)
  })

  it('marks incomplete coverage on request, once', async () => {
    const { tracker, states } = await rig()
    tracker.noteExternalCoverage(SESSION)
    tracker.noteExternalCoverage(SESSION)
    expect(states).toHaveLength(1)
    expect(states[0]).toMatchObject({ state: 'partial', reasons: [EXTERNAL_COVERAGE_INCOMPLETE] })
  })

  it('ignores records and marks for a session with no open turn', async () => {
    const { tracker } = await rig()
    await tracker.seal(SESSION, 1)
    tracker.noteExternalRecord(SESSION, record())
    tracker.noteExternalCoverage(SESSION)
    tracker.noteExternalRecord(SessionId('unknown-session'), record())
    tracker.noteExternalCoverage(SessionId('unknown-session'))
  })

  it('ignores records for a turn whose journal could not open', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-marks-broken-'))
    homes.push(home)
    const journal: ChangeJournal = {
      ...await createChangeJournal({ root: join(home, 'journal') }),
      begin: async () => { throw new Error('journal offline') },
    }
    const tracker = createInPlaceChangeJournal({
      journal,
      readPrior: async () => ({ kind: 'absent' }),
      readAfter: async () => ({ kind: 'absent' }),
    })
    await tracker.open(SESSION, 1, home)
    tracker.noteExternalRecord(SESSION, record())
    tracker.noteExternalCoverage(SESSION)
  })
})

describe('the sealed-turn listener', () => {
  it('receives the sealed record, and a listener that throws only produces a warning', async () => {
    const { tracker, sealed } = await rig()
    await tracker.seal(SESSION, 1)
    expect(sealed).toHaveLength(1)
    expect(sealed[0]).toMatchObject({ sealed: true, turn: 1 })

    const home = await mkdtemp(join(tmpdir(), 'ta-marks-throw-'))
    homes.push(home)
    const root = join(home, 'workspace')
    await mkdir(root)
    const warn = vi.fn<(message: string) => void>()
    const throwing = createInPlaceChangeJournal({
      journal: await createChangeJournal({ root: join(home, 'journal') }),
      readPrior: async () => ({ kind: 'absent' }),
      readAfter: async () => ({ kind: 'absent' }),
      onSealed: () => { throw new Error('listener bug') },
      warn,
    })
    await throwing.open(SESSION, 1, root)
    await expect(throwing.seal(SESSION, 1)).resolves.toMatchObject({ state: 'tracking' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sealed listener failed: listener bug'))
  })
})

describe('path keys', () => {
  it('meets typed and stored spellings at one key, and keeps case apart when the filesystem does', () => {
    expect(pathKey('Src/Ñandú.TXT', true)).toBe(pathKey('src/ñandú.txt', true))
    expect(pathKey('Src/a.txt', false)).not.toBe(pathKey('src/a.txt', false))
    expect(pathKey('cafe\u0301.txt', false)).toBe(pathKey('caf\u00e9.txt', false))
    expect(externalKey('A.TXT') === externalKey('a.txt')).toBe(process.platform === 'win32' || process.platform === 'darwin')
  })
})

describe('undo conflicts and the external timeline', () => {
  async function undoRig(externalChanges: (sessionId: string, since: number) => Promise<ReadonlyMap<string, { at: number; change: 'modified'; phase: 'idle' }>>) {
    const home = await mkdtemp(join(tmpdir(), 'ta-marks-undo-'))
    homes.push(home)
    const workspace = join(home, 'ws')
    await mkdir(workspace)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    const journal: ChangeJournal = await createChangeJournal({ root: join(home, 'journal') })
    const warn = vi.fn<(message: string) => void>()
    const undo = createWorkspaceUndo({
      journal,
      files: () => ctx.get('fs'),
      maxFileBytes: 4096,
      hasOpenTurn: () => false,
      warn,
      externalChanges,
    })
    await writeFile(join(workspace, 'a.txt'), 'before')
    const turn = await journal.begin('s1', 1, workspace)
    await turn.capture('a.txt', { kind: 'file', bytes: new TextEncoder().encode('before') })
    await writeFile(join(workspace, 'a.txt'), 'agent')
    await turn.seal({ read: async () => ({ kind: 'file', bytes: new TextEncoder().encode('agent') }) })
    await writeFile(join(workspace, 'a.txt'), 'someone else')
    const replaceWithDirectory = async (): Promise<void> => {
      await rm(join(workspace, 'a.txt'))
      await mkdir(join(workspace, 'a.txt'))
    }
    return { undo, warn, replaceWithDirectory }
  }

  // `externalKey` folds case by the platform default, so the annotation exists only
  // where the filesystem treats `A.TXT` and `a.txt` as one file.
  it.skipIf(!FILESYSTEM_IGNORES_CASE)('annotates a conflict with the latest watcher observation for the path, in any case spelling', async () => {
    const { undo } = await undoRig(async () => new Map([[externalKey('A.TXT'), { at: 5, change: 'modified' as const, phase: 'idle' as const }]]))
    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed', external: { at: 5, change: 'modified', phase: 'idle' } }])
  })

  it('does not annotate a conflict the watcher cannot explain', async () => {
    const { undo, replaceWithDirectory } = await undoRig(async () => new Map([[externalKey('a.txt'), { at: 5, change: 'modified' as const, phase: 'idle' as const }]]))
    await replaceWithDirectory()
    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(report.conflicts).toHaveLength(1)
    expect(report.conflicts[0]?.reason).not.toBe('content-changed')
    expect(report.conflicts[0]?.external).toBeUndefined()
  })

  it('leaves a conflict unannotated when the watcher saw nothing for it', async () => {
    const { undo } = await undoRig(async () => new Map())
    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
  })

  it('reports the conflict without an annotation when the timeline cannot be read', async () => {
    const { undo, warn } = await undoRig(async () => { throw new Error('timeline unreadable') })
    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timeline unavailable for undo conflicts'))
  })
})
