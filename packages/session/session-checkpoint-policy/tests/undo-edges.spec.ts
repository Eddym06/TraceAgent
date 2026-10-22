/**
 * Edge cases for the undo engine and its recovery records: malformed records,
 * unreadable plans, and destinations that are no longer regular files.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import {
  createChangeJournal, parseUndoRecovery, readUndoRecoveries, UndoApplyError, UndoUnavailableError, writeUndoRecovery,
} from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'

const contexts: Context[] = []
const homes: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

interface EdgeHarness {
  readonly ctx: Context
  readonly workspace: string
  readonly journalRoot: string
  readonly journal: ChangeJournal
  readonly undo: ReturnType<typeof createWorkspaceUndo>
}

async function setup(): Promise<EdgeHarness> {
  const home = await mkdtemp(join(tmpdir(), 'ta-undo-edge-'))
  homes.push(home)
  const workspace = join(home, 'ws')
  await mkdir(workspace)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const journalRoot = join(home, 'journal')
  const journal = await createChangeJournal({ root: journalRoot, limits: { maxFileBytes: 16 } })
  const undo = createWorkspaceUndo({ journal, files: () => ctx.get('fs'), maxFileBytes: 16, hasOpenTurn: () => false })
  return { ctx, workspace, journalRoot, journal, undo }
}

describe('undo errors', () => {
  it('names the session and reason it reports', () => {
    expect(new UndoUnavailableError('s1', 'not-in-place')).toMatchObject({
      name: 'UndoUnavailableError', sessionId: 's1', reason: 'not-in-place',
    })
    const failure = new UndoApplyError('s1', ['a.txt'], [], new Error('denied'))
    expect(failure.message).toContain('a.txt')
    expect(failure.name).toBe('UndoApplyError')
  })
})

describe('undo recovery records', () => {
  it('rejects malformed records and tolerates a missing root', async () => {
    expect(parseUndoRecovery(null, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 2 }, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 1, sessionId: 's1', fromTurn: 0, root: '/w', startedAt: 1, files: [] }, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 1, sessionId: 's1', fromTurn: 1, root: '', startedAt: 1, files: [] }, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 1, sessionId: 's1', fromTurn: 1, root: '/w', startedAt: 'x', files: [] }, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 1, sessionId: 's1', fromTurn: 1, root: '/w', startedAt: 1, files: [{}] }, 's1')).toBeUndefined()
    expect(parseUndoRecovery({ version: 1, sessionId: 'other', fromTurn: 1, root: '/w', startedAt: 1, files: [] }, 's1')).toBeUndefined()

    const home = await mkdtemp(join(tmpdir(), 'ta-undo-rec-'))
    homes.push(home)
    expect(await readUndoRecoveries(join(home, 'absent'))).toEqual([])
    await mkdir(join(home, 'journal', 's1'), { recursive: true })
    await writeFile(join(home, 'journal', 's1', 'undo.json'), '{not json')
    // A legal Windows directory name that is not a valid session id, so the scan skips it.
    await mkdir(join(home, 'journal', 'skipped dir'), { recursive: true })
    expect(await readUndoRecoveries(join(home, 'journal'))).toEqual([{ sessionId: 's1', record: undefined }])
  })

  it('discards an unreadable record during recovery', async () => {
    const { undo, journalRoot } = await setup()
    await mkdir(join(journalRoot, 's1'), { recursive: true })
    await writeFile(join(journalRoot, 's1', 'undo.json'), '{not json')

    expect(await undo.recoverPending()).toBe(0)
    await expect(readFile(join(journalRoot, 's1', 'undo.json'), 'utf8')).rejects.toThrow()
  })

  it('leaves a path a third party changed while the undo was abandoned', async () => {
    const { undo, journal, journalRoot, workspace } = await setup()
    await writeFile(join(workspace, 'a.txt'), 'third\n')
    const current = await journal.storeBlob('s1', Buffer.from('start\n'))
    await writeUndoRecovery(journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: workspace,
      startedAt: 1,
      files: [{
        path: 'a.txt',
        action: 'restored',
        targetHash: createHash('sha256').update('target\n').digest('hex'),
        currentHash: current,
      }],
    })

    expect(await undo.recoverPending()).toBe(1)
    expect(await readFile(join(workspace, 'a.txt'), 'utf8')).toBe('third\n')
  })
})

describe('undo destination checks', () => {
  it('reports a directory as not a file', async () => {
    const { ctx, undo, journal, workspace } = await setup()
    const turn = await journal.begin('s1', 1, workspace)
    const target = await ctx.fs.resolve('dir.txt', { cwd: workspace })
    await turn.capture('dir.txt', await readFileState(ctx.fs, target, 16))
    await mkdir(join(workspace, 'dir.txt'))
    await turn.seal({ read: async () => ({ kind: 'absent' }) })

    const report = await undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(report.conflicts).toEqual([{ path: 'dir.txt', reason: 'not-a-file' }])
  })

  it('reports a file larger than the cap as too large', async () => {
    const { ctx, undo, journal, workspace } = await setup()
    await writeFile(join(workspace, 'big.txt'), 'small\n')
    const turn = await journal.begin('s1', 1, workspace)
    const target = await ctx.fs.resolve('big.txt', { cwd: workspace })
    await turn.capture('big.txt', await readFileState(ctx.fs, target, 16))
    await writeFile(join(workspace, 'big.txt'), 'x'.repeat(32))
    await turn.seal({ read: async () => ({ kind: 'absent' }) })

    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(report.conflicts).toMatchObject([{ path: 'big.txt', reason: 'too-large', detail: '32 bytes' }])
  })

  it('treats an unreadable current file as too large', async () => {
    const { ctx, undo, journal, workspace } = await setup()
    await writeFile(join(workspace, 'a.txt'), 'a0\n')
    const turn = await journal.begin('s1', 1, workspace)
    const target = await ctx.fs.resolve('a.txt', { cwd: workspace })
    await turn.capture('a.txt', await readFileState(ctx.fs, target, 16))
    await writeFile(join(workspace, 'a.txt'), 'a1\n')
    await turn.seal({ read: async () => ({ kind: 'absent' }) })
    const files = ctx.fs
    const original = files.readBytes.bind(files)
    Object.assign(files, {
      readBytes: async (...args: Parameters<typeof original>) => {
        if ((args[0] as { displayPath?: string }).displayPath?.includes('a.txt') === true) throw new Error('denied')
        return await original(...args)
      },
    })

    const report = await undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(report.conflicts).toMatchObject([{ path: 'a.txt', reason: 'unreadable', detail: 'unknown' }])
  })

  it('skips a path the turn created and removed again once it is absent', async () => {
    const { undo, journalRoot, workspace } = await setup()
    await mkdir(join(journalRoot, 's1', 'turns'), { recursive: true })
    // A valid durable record for a nested path whose turn ended with no after hash.
    await writeFile(join(journalRoot, 's1', 'turns', '1.json'), JSON.stringify({
      version: 1,
      sessionId: 's1',
      root: workspace,
      turn: 1,
      startedAt: 1,
      sealed: true,
      limits: [],
      entries: [{ path: 'a/b.txt', existedBefore: false, size: 0 }],
    }))

    const report = await undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report).toMatchObject({ applied: [], conflicts: [], skipped: 1, dryRun: false })
  })
})
