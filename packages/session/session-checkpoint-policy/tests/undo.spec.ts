/**
 * Undo against a real change journal and the real local filesystem: prior bytes
 * restored, conflicts detected by raw-byte hash, forbidden paths rejected, and
 * a failed restore rolled back to the state the plan recorded.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { FsError } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import { createChangeJournal } from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal, ChangeJournalTurn } from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'
import type { WorkspaceUndoTarget } from '@eddym06/traceagent-workspace-change-journal'

const contexts: Context[] = []
const homes: string[] = []
const MAX_BYTES = 4096

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

interface Harness {
  readonly ctx: Context
  readonly home: string
  readonly workspace: string
  readonly journalRoot: string
  readonly journal: ChangeJournal
  readonly undo: WorkspaceUndoTarget
}

async function harness(options: { maxFilesPerTurn?: number } = {}): Promise<Harness> {
  const home = await mkdtemp(join(tmpdir(), 'ta-undo-'))
  homes.push(home)
  const workspace = join(home, 'ws')
  await mkdir(workspace)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const journalRoot = join(home, 'journal')
  const journal = await createChangeJournal({
    root: journalRoot,
    limits: { maxFileBytes: MAX_BYTES, ...options.maxFilesPerTurn === undefined ? {} : { maxFilesPerTurn: options.maxFilesPerTurn } },
  })
  const undo = createWorkspaceUndo({
    journal,
    files: () => ctx.get('fs'),
    maxFileBytes: MAX_BYTES,
    hasOpenTurn: () => false,
  })
  return { ctx, home, workspace, journalRoot, journal, undo }
}

/** Byte-for-byte hash of every regular file under a root, path-sorted. */
async function treeHash(root: string): Promise<string> {
  const rows: string[] = []
  async function walk(directory: string, prefix: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relativePath)
        continue
      }
      if (!entry.isFile()) continue
      const bytes = await readFile(join(directory, entry.name))
      rows.push(`${relativePath}:${createHash('sha256').update(bytes).digest('hex')}`)
    }
  }
  await walk(root, '')
  rows.sort()
  return createHash('sha256').update(rows.join('\n')).digest('hex')
}

/** Capture the prior bytes of one path the way the policy does before a mutation. */
async function capture(h: Harness, turn: ChangeJournalTurn, path: string): Promise<void> {
  const target = await h.ctx.fs.resolve(path, { cwd: h.workspace })
  await turn.capture(path, await readFileState(h.ctx.fs, target, MAX_BYTES))
}

/** Write through the real backend after capturing the prior state. */
async function writeTurned(h: Harness, turn: ChangeJournalTurn, path: string, text: string): Promise<void> {
  await capture(h, turn, path)
  await h.ctx.fs.writeText(await h.ctx.fs.resolve(path, { cwd: h.workspace }), text)
}

/** Remove through the real backend after capturing the prior state. */
async function removeTurned(h: Harness, turn: ChangeJournalTurn, path: string): Promise<void> {
  await capture(h, turn, path)
  await h.ctx.fs.remove(await h.ctx.fs.resolve(path, { cwd: h.workspace }))
}

/** Seal a turn with after hashes read from the real workspace. */
async function seal(h: Harness, turn: ChangeJournalTurn): Promise<void> {
  await turn.seal({
    read: async path => await readFileState(
      h.ctx.fs,
      await h.ctx.fs.resolve(path, { cwd: h.workspace }),
      MAX_BYTES,
    ),
  })
}

/** Open, mutate, and seal one turn. */
async function runTurn(h: Harness, session: string, turn: number, actions: (turn: ChangeJournalTurn) => Promise<void>): Promise<void> {
  const handle = await h.journal.begin(session, turn, h.workspace)
  await actions(handle)
  await seal(h, handle)
}

/** Rewrite one stored turn to add limits, simulating a degraded record. */
async function addLimits(h: Harness, session: string, turn: number, limits: string[]): Promise<void> {
  const file = join(h.journalRoot, session, 'turns', `${turn}.json`)
  const record = JSON.parse(await readFile(file, 'utf8')) as { limits: string[] }
  record.limits = [...record.limits, ...limits]
  await writeFile(file, JSON.stringify(record))
}

describe('workspace undo', () => {
  it('restores a created, an edited, and a removed file, then rejects a second undo', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'edited.txt'), 'old\n')
    await writeFile(join(h.workspace, 'removed.txt'), 'bye\n')
    const initial = await treeHash(h.workspace)
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'created.txt', 'new\n')
      await writeTurned(h, turn, 'edited.txt', 'changed\n')
      await removeTurned(h, turn, 'removed.txt')
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report).toEqual({
      applied: [
        { path: 'created.txt', action: 'removed' },
        { path: 'edited.txt', action: 'restored' },
        { path: 'removed.txt', action: 'restored' },
      ],
      conflicts: [],
      skipped: 0,
      modeRestored: false,
      dryRun: false,
      // The undo registers the state it put the workspace in, linked from the turn.
      restorationId: 'undo-1-1',
    })
    expect(await treeHash(h.workspace)).toBe(initial)
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'all', restorationId: 'undo-1-1' })
    expect((await h.journal.restorations('s1')).map(record => [record.id, record.kind, record.mode])).toEqual([['undo-1-1', 'undo', 'all']])
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoUnavailableError', reason: 'already-undone' })
  })

  it('reports a hand-edited file as a conflict and restores it under force', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'old\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'a.txt', 'turn\n') })
    await writeFile(join(h.workspace, 'a.txt'), 'hand\n')

    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(blocked.applied).toEqual([])
    expect(blocked.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('hand\n')

    const forced = await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(forced.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('old\n')
  })

  it('restores only the selected paths and consumes the turn when the selection covers the rest', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
    })

    const dry = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['a.txt'], dryRun: true })
    expect(dry.applied).toEqual([{ path: 'a.txt', action: 'restored', linesAdded: 1, linesRemoved: 1 }])

    const empty = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: [], partial: true })
    expect(empty.applied).toEqual([])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()

    const first = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['a.txt'], partial: true })
    expect(first.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b1\n')
    // The kept path leaves the turn available for a later review.
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()

    // An already-restored path is skipped and does not consume the kept one.
    const again = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['a.txt'], partial: true })
    expect(again.applied).toEqual([])
    expect(again.skipped).toBe(1)
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()

    const second = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['b.txt'], partial: true })
    expect(second.applied).toEqual([{ path: 'b.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'all' })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoUnavailableError', reason: 'already-undone' })
  })

  it('keeps a conflict outside the selection from blocking a selected restore', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
    })
    await writeFile(join(h.workspace, 'a.txt'), 'hand\n')

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['b.txt'], partial: true })
    expect(report.applied).toEqual([{ path: 'b.txt', action: 'restored' }])
    expect(report.conflicts).toEqual([])
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('hand\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('does not consume the turns when a path-scoped recovery finishes', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'a.txt', 'a1\n') })
    await writeFile(join(h.journalRoot, 's1', 'undo.json'), JSON.stringify({
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [],
      consume: false,
    }))

    expect(await h.undo.recoverPending()).toBe(1)
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    await expect(readFile(join(h.journalRoot, 's1', 'undo.json'), 'utf8')).rejects.toThrow()
  })

  it('reports a file the turn removed and the user recreated as a conflict', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'gone.txt'), 'old\n')
    await runTurn(h, 's1', 1, async (turn) => { await removeTurned(h, turn, 'gone.txt') })
    await writeFile(join(h.workspace, 'gone.txt'), 'mine\n')

    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(blocked.conflicts).toEqual([{ path: 'gone.txt', reason: 'recreated' }])

    const forced = await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(forced.applied).toEqual([{ path: 'gone.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'gone.txt'), 'utf8')).toBe('old\n')
  })

  it('restores a removed file the user deleted again', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'gone.txt'), 'old\n')
    await runTurn(h, 's1', 1, async (turn) => { await removeTurned(h, turn, 'gone.txt') })
    // Deleting the already-absent path keeps the expected after state, so the restore simply runs.
    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(report.applied).toEqual([{ path: 'gone.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'gone.txt'), 'utf8')).toBe('old\n')
  })

  it('rolls every applied file back when the backend rejects one write', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await writeFile(join(h.workspace, 'c.txt'), 'c0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
      await writeTurned(h, turn, 'c.txt', 'c1\n')
    })
    const beforeUndo = await treeHash(h.workspace)
    let writes = 0
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 2) throw new FsError('no space left on device', 'FS_IO_ERROR')
        return await original(...args)
      },
    })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['b.txt'] })
    expect(await treeHash(h.workspace)).toBe(beforeUndo)
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('rolls back when the second file is locked by another program', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
    })
    const beforeUndo = await treeHash(h.workspace)
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 2) throw new FsError('EBUSY: resource busy or locked', 'FS_IO_ERROR', { cause: 'EBUSY' })
        return await original(...args)
      },
    })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['b.txt'] })
    expect(await treeHash(h.workspace)).toBe(beforeUndo)
  })

  it('rejects turn records carrying a traversal, an absolute path, or a drive letter', async () => {
    for (const hostile of ['../escape.txt', '/etc/passwd', 'C:/windows/system32/x.txt']) {
      const h = await harness()
      const file = join(h.journalRoot, 's1', 'turns', '1.json')
      await mkdir(join(h.journalRoot, 's1', 'turns'), { recursive: true })
      await writeFile(file, JSON.stringify({
        version: 1,
        sessionId: 's1',
        root: h.workspace,
        turn: 1,
        startedAt: 1,
        sealed: true,
        limits: [],
        entries: [{ path: hostile, existedBefore: true, size: 1, beforeHash: 'a'.repeat(64) }],
      }))
      await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
        .rejects.toMatchObject({ name: 'UndoUnavailableError', reason: 'turn-corrupt' })
    }
  })

  it('refuses a destination that is a symbolic link today', async (testContext) => {
    const h = await harness()
    await writeFile(join(h.workspace, 'link.txt'), 'old\n')
    await writeFile(join(h.workspace, 'outside.txt'), 'outside\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'link.txt', 'turn\n') })
    await rm(join(h.workspace, 'link.txt'))
    try {
      await symlink(join(h.workspace, 'outside.txt'), join(h.workspace, 'link.txt'))
    } catch {
      // Windows without developer mode forbids symlink creation; the branch is unreachable here.
      testContext.skip()
      return
    }

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(report.applied).toEqual([])
    expect(report.conflicts).toEqual([{ path: 'link.txt', reason: 'symlink' }])
    expect(await readFile(join(h.workspace, 'outside.txt'), 'utf8')).toBe('outside\n')
  })

  it('restores the state before the oldest selected turn when two turns touch the same file', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'shared.txt'), 'v0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'shared.txt', 'v1\n') })
    await runTurn(h, 's1', 2, async (turn) => { await writeTurned(h, turn, 'shared.txt', 'v2\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toEqual([{ path: 'shared.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'shared.txt'), 'utf8')).toBe('v0\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeDefined()
    expect((await h.journal.read('s1', 2))?.undone).toBeDefined()
  })

  it('undoes only the last turn when fromTurn names it', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'shared.txt'), 'v0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'shared.txt', 'v1\n') })
    await runTurn(h, 's1', 2, async (turn) => { await writeTurned(h, turn, 'shared.txt', 'v2\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 2 })

    expect(report.applied).toEqual([{ path: 'shared.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'shared.txt'), 'utf8')).toBe('v1\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    expect((await h.journal.read('s1', 2))?.undone).toBeDefined()
  })

  it('restores only the turn suffix the request names', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'shared.txt'), 'v0\n')
    await writeFile(join(h.workspace, 'later.txt'), 'l0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'shared.txt', 'v1\n') })
    await runTurn(h, 's1', 2, async (turn) => { await writeTurned(h, turn, 'later.txt', 'l1\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 2 })

    expect(report.applied).toEqual([{ path: 'later.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'shared.txt'), 'utf8')).toBe('v1\n')
    expect(await readFile(join(h.workspace, 'later.txt'), 'utf8')).toBe('l0\n')
    expect((await h.journal.read('s1', 2))?.undone).toBeDefined()
  })

  it('rejects a partial turn unless the request accepts one, then restores what it kept', async () => {
    const h = await harness({ maxFilesPerTurn: 1 })
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
    })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'turn-partial' })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true })
    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b1\n')
  })

  it('rejects a turn whose after state was unavailable', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'a.txt', 'a1\n') })
    await addLimits(h, 's1', 1, ['after-state-read-failed'])

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true }))
      .rejects.toMatchObject({ reason: 'turn-unavailable' })
  })

  it('rejects an unknown turn and a session that never ran in place', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'a.txt', 'a1\n') })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 4 }))
      .rejects.toMatchObject({ reason: 'turn-unknown' })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 0 }))
      .rejects.toMatchObject({ reason: 'turn-unknown' })
    await expect(h.undo.undo({ sessionId: 'other', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'not-in-place' })
  })

  it('applies nothing for a dry run and leaves the tree byte-identical', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 's1', 1, async (turn) => { await writeTurned(h, turn, 'a.txt', 'a1\n') })
    const before = await treeHash(h.workspace)
    const mtimeBefore = (await stat(join(h.workspace, 'a.txt'))).mtimeMs

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    expect(report.dryRun).toBe(true)
    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored', linesAdded: 1, linesRemoved: 1 }])
    expect(report.totalLinesAdded).toBe(1)
    expect(report.totalLinesRemoved).toBe(1)
    expect(await treeHash(h.workspace)).toBe(before)
    expect((await stat(join(h.workspace, 'a.txt'))).mtimeMs).toBe(mtimeBefore)
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('names the coverage gaps the selected turns recorded', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    const handle = await h.journal.begin('s1', 1, h.workspace)
    await writeTurned(h, handle, 'a.txt', 'a1\n')
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), MAX_BYTES),
      coverage: ['external-change-detected'],
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    expect(report.coverage).toEqual(['external-change-detected'])
    expect(report.applied).toHaveLength(1)
  })

  it('restores twenty mixed paths to the initial tree hash', async () => {
    const h = await harness({ maxFilesPerTurn: 100 })
    const created: string[] = []
    const edited: string[] = []
    const removed: string[] = []
    for (let index = 0; index < 7; index += 1) {
      created.push(`created-${index}.txt`)
      edited.push(`edited-${index}.txt`)
      removed.push(`removed-${index}.txt`)
      await writeFile(join(h.workspace, `edited-${index}.txt`), `e${index}-0\n`)
      await writeFile(join(h.workspace, `removed-${index}.txt`), `r${index}-0\n`)
    }
    await writeFile(join(h.workspace, 'kept.txt'), 'kept\n')
    const initial = await treeHash(h.workspace)

    await runTurn(h, 's1', 1, async (turn) => {
      for (const path of created) await writeTurned(h, turn, path, 'created\n')
      for (const path of edited) await writeTurned(h, turn, path, 'edited\n')
      for (const path of removed) await removeTurned(h, turn, path)
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toHaveLength(21)
    expect(report.conflicts).toEqual([])
    expect(await treeHash(h.workspace)).toBe(initial)
  })

  it('completes an abandoned recovery plan left by a process that died mid-restore', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 's1', 1, async (turn) => {
      await writeTurned(h, turn, 'a.txt', 'a1\n')
      await writeTurned(h, turn, 'b.txt', 'b1\n')
    })
    // Simulate a crash after the first path was restored: the recovery record
    // names both paths, and the workspace shows one restored and one pending.
    const aBytes = Buffer.from('a0\n')
    const bCurrent = Buffer.from('b1\n')
    const aHash = createHash('sha256').update(aBytes).digest('hex')
    const bCurrentHash = createHash('sha256').update(bCurrent).digest('hex')
    const bTargetHash = createHash('sha256').update(Buffer.from('b0\n')).digest('hex')
    await h.journal.storeBlob('s1', bCurrent)
    await h.journal.storeBlob('s1', aBytes)
    await writeFile(join(h.workspace, 'a.txt'), aBytes)
    const { writeUndoRecovery } = await import('@eddym06/traceagent-workspace-change-journal')
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [
        { path: 'a.txt', action: 'restored', targetHash: aHash, currentHash: createHash('sha256').update(Buffer.from('a1\n')).digest('hex') },
        { path: 'b.txt', action: 'restored', targetHash: bTargetHash, currentHash: bCurrentHash },
      ],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'all' })
    await expect(readFile(join(h.journalRoot, 's1', 'undo.json'), 'utf8')).rejects.toThrow()
  })

  it('creates no journal root until the first turn opens', async () => {
    const h = await harness()
    expect(await readdir(h.home)).toEqual(['ws'])
    await h.journal.begin('s1', 1, h.workspace)
    expect((await readdir(h.journalRoot)).sort()).toEqual(['s1'])
  })
})
