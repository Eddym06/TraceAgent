/**
 * Revision of the undo contract: turn-suffix selection, rollback accounting,
 * startup recovery gating, per-session exclusion, stale-version races, bounded
 * batching, cross-turn chaining, recovery-root validation, and dot-dot names.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { FsError } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import {
  createChangeJournal, deleteUndoRecovery, readUndoRecoveries, writeUndoRecovery,
} from '@eddym06/traceagent-workspace-change-journal'
import type {
  ChangeJournal, ChangeJournalLimits, ChangeJournalTurn,
} from '@eddym06/traceagent-workspace-change-journal'
import { createInPlaceChangeJournal, readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'

const contexts: Context[] = []
const homes: string[] = []
const CAP = 2 * 1024 * 1024

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

interface H {
  readonly ctx: Context
  readonly workspace: string
  readonly journalRoot: string
  readonly journal: ChangeJournal
  readonly undo: ReturnType<typeof createWorkspaceUndo>
}

async function harness(
  openTurn: (sessionId: string) => boolean = () => false,
  limits: ChangeJournalLimits = { maxFileBytes: CAP },
): Promise<H> {
  const home = await mkdtemp(join(tmpdir(), 'ta-undo-rev-'))
  homes.push(home)
  const workspace = join(home, 'ws')
  await mkdir(workspace)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const journalRoot = join(home, 'journal')
  const journal = await createChangeJournal({ root: journalRoot, limits })
  const undo = createWorkspaceUndo({
    journal,
    files: () => ctx.get('fs'),
    maxFileBytes: CAP,
    hasOpenTurn: openTurn,
  })
  return { ctx, workspace, journalRoot, journal, undo }
}

async function write(h: H, turn: ChangeJournalTurn, path: string, text: string): Promise<void> {
  const target = await h.ctx.fs.resolve(path, { cwd: h.workspace })
  await turn.capture(path, await readFileState(h.ctx.fs, target, CAP))
  await h.ctx.fs.writeText(target, text)
}

async function turn(h: H, number: number, body: (handle: ChangeJournalTurn) => Promise<void>, session = 's1'): Promise<void> {
  const handle = await h.journal.begin(session, number, h.workspace)
  await body(handle)
  await handle.seal({
    read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
  })
}

describe('turn-suffix selection', () => {
  it('undoes only the last of three turns', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await writeFile(join(h.workspace, 'c.txt'), 'c0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'b.txt', 'b1\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'c.txt', 'c1\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 3 })

    expect(report.applied).toEqual([{ path: 'c.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b1\n')
    expect(await readFile(join(h.workspace, 'c.txt'), 'utf8')).toBe('c0\n')
  })

  it('undoes a range from the named turn to the last one', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'b.txt', 'b1\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'c.txt', 'c1\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 2 })

    expect(report.applied).toEqual([
      { path: 'b.txt', action: 'restored' },
      { path: 'c.txt', action: 'restored' },
    ])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect(await readFile(join(h.workspace, 'c.txt'), 'utf8')).toBe('c0\n')
  })

  it('undoes a turn created after an earlier range was undone', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'a.txt', 'a2\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'a.txt', 'a3\n') })
    expect((await h.undo.undo({ sessionId: 's1', fromTurn: 3 })).applied).toHaveLength(1)

    await turn(h, 4, async (handle) => { await write(h, handle, 'a.txt', 'a4\n') })
    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 4 })

    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    // The file is back at the state turn 3 left, which is what turn 4 started from.
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a2\n')
  })

  it('steps back one turn at a time, skipping turns already undone from the newest end', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'b.txt', 'b1\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'c.txt', 'c1\n') })
    await h.undo.undo({ sessionId: 's1', fromTurn: 2 })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 2 }))
      .rejects.toMatchObject({ name: 'UndoUnavailableError', reason: 'already-undone' })
    // Turns 2 and 3 are already undone; only turn 1 is still pending.
    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    for (const name of ['a', 'b', 'c']) {
      expect(await readFile(join(h.workspace, `${name}.txt`), 'utf8')).toBe(`${name}0\n`)
    }
  })

  it('undoes the last turn, then the one before it, in two separate steps', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'a.txt', 'a2\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'a.txt', 'a3\n') })

    await h.undo.undo({ sessionId: 's1', fromTurn: 3 })
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a2\n')
    await h.undo.undo({ sessionId: 's1', fromTurn: 2 })
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
  })

  it('marks in the timeline the finished turns that recorded no file', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async () => {})
    await turn(h, 2, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const { turns } = await h.undo.timeline('s1')
    expect(turns).toEqual([{ turn: 1, empty: true }, { turn: 2 }])
  })

  it('chains over turns undone in full, as after a turn is run again', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c', 'd']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'b.txt', 'b1\n') })
    await turn(h, 3, async (handle) => { await write(h, handle, 'c.txt', 'c1\n') })
    await h.undo.undo({ sessionId: 's1', fromTurn: 2 })
    // A new turn runs after the undo: turns 2 and 3 now sit between pending turns 1 and 4.
    await turn(h, 4, async (handle) => { await write(h, handle, 'd.txt', 'd1\n') })

    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    for (const name of ['a', 'b', 'c', 'd']) expect(await readFile(join(h.workspace, `${name}.txt`), 'utf8')).toBe(`${name}0\n`)
  })

  it('rejects a range with a partly undone turn older than a pending one', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'd']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'b.txt', 'b1\n') })
    await writeFile(join(h.workspace, 'b.txt'), 'edited by hand\n')
    await h.undo.undo({ sessionId: 's1', fromTurn: 2, partial: true })
    await turn(h, 3, async (handle) => { await write(h, handle, 'd.txt', 'd1\n') })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoUnavailableError', reason: 'undone-in-range' })
  })
})

describe('rollback accounting', () => {
  it('keeps the recovery plan when a rollback fails and recovers it later', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await turn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 2 || writes === 3) throw new FsError('busy', 'FS_IO_ERROR')
        return await original(...args)
      },
    })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['b.txt'], rollbackFailed: ['a.txt'] })
    expect((await readUndoRecoveries(h.journalRoot)).map(entry => entry.sessionId)).toEqual(['s1'])

    Object.assign(files, { writeBytes: original })
    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect(await readUndoRecoveries(h.journalRoot)).toEqual([])
    expect((await h.journal.read('s1', 1))?.undone).toBeDefined()
  })
})

describe('startup recovery gate', () => {
  it('holds open() until the recovery sweep finishes', async () => {
    const h = await harness()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const tracker = createInPlaceChangeJournal({
      journal: h.journal,
      readPrior: async () => ({ kind: 'absent' }),
      readAfter: async () => ({ kind: 'absent' }),
      whenReady: async () => { await gate },
    })
    let settled = false
    const opening = tracker.open('s1' as never, 1, h.workspace).then(() => { settled = true })

    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(settled).toBe(false)
    release?.()
    await opening
    expect(settled).toBe(true)
  })

  it('recovers without reporting an unattributed mutation', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a1\n')
    const tracker = createInPlaceChangeJournal({
      journal: h.journal,
      readPrior: async target => await readFileState(h.ctx.fs, target, CAP),
      readAfter: async (root, path) => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: root }), CAP),
    })
    h.ctx.on('fs/before-mutate', async (target, kind, actor) => { await tracker.capture(actor, target, kind) })
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await turn(h, 2, async (handle) => { await write(h, handle, 'a.txt', 'a2\n') })
    const target = await h.ctx.fs.resolve('a.txt', { cwd: h.workspace })
    const current = await h.ctx.fs.readBytes(target, undefined, CAP)
    const currentHash = await h.journal.storeBlob('s1', current)
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 2,
      root: h.workspace,
      startedAt: 1,
      files: [{
        path: 'a.txt',
        action: 'restored',
        targetHash: createHash('sha256').update('a1\n').digest('hex'),
        currentHash,
      }],
    })

    // The test's own setup writes run without a tool actor; recovery must add none.
    const before = tracker.unattributed
    expect(await h.undo.recoverPending()).toBe(1)
    expect(tracker.unattributed).toBe(before)
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    await tracker.open('s1' as never, 3, h.workspace)
    expect((await h.journal.read('s1', 3))?.entries).toEqual([])
  })
})

describe('concurrency', () => {
  it('rejects a second undo while the first is running', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        await gate
        return await original(...args)
      },
    })

    const first = h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'undo-in-progress' })
    release?.()
    await first
  })

  it('rejects an undo while the session has an open turn', async () => {
    const h = await harness(() => true)
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'undo-in-progress' })
  })
})

describe('races and chaining', () => {
  it('turns a write that lost the version race into a conflict', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        // The user edits the file between the engine's read and its write.
        await writeFile((args[0] as { displayPath: string }).displayPath, 'user\n')
        return await original(...args)
      },
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('user\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('reports a file the user changed between two selected turns', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'v0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'v1\n') })
    await writeFile(join(h.workspace, 'a.txt'), 'user\n')
    await turn(h, 2, async (handle) => { await write(h, handle, 'a.txt', 'v2\n') })

    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(blocked.conflicts).toEqual([{ path: 'a.txt', reason: 'modified-between-turns' }])

    const forced = await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(forced.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('v0\n')
  })
})

describe('recovery record validation', () => {
  it('discards a plan whose root disagrees with the journal', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a1\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: join(h.workspace, 'elsewhere'),
      startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: null, currentHash: null }],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    await expect(readFile(join(h.journalRoot, 's1', 'undo.json'), 'utf8')).rejects.toThrow()
    await deleteUndoRecovery(h.journalRoot, 's1')
  })
})

describe('path spelling', () => {
  it('restores a file whose name starts with two dots', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, '..name.txt'), 'dot0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, '..name.txt', 'dot1\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toEqual([{ path: '..name.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, '..name.txt'), 'utf8')).toBe('dot0\n')
  })
})

describe('bounded reading', () => {
  it('restores two thousand small files', async () => {
    const h = await harness()
    const paths: string[] = []
    for (let index = 0; index < 2000; index += 1) {
      const path = `small-${index}.txt`
      paths.push(path)
      await writeFile(join(h.workspace, path), 'old\n')
    }
    const handle = await h.journal.begin('s1', 1, h.workspace)
    for (const path of paths) await write(h, handle, path, 'new\n')
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toHaveLength(2000)
    expect(await readFile(join(h.workspace, 'small-1999.txt'), 'utf8')).toBe('old\n')
    // About 25 s on Linux and 80 s on a plain Windows runner, but past 300 s in
    // the instrumented Windows coverage partition, where every file call is slower.
  }, 600_000)

  it('keeps peak memory bounded while restoring five hundred large files', async () => {
    const h = await harness()
    const chunk = 'x'.repeat(1024 * 1024)
    const paths: string[] = []
    for (let index = 0; index < 500; index += 1) {
      const path = `large-${index}.txt`
      paths.push(path)
      await writeFile(join(h.workspace, path), chunk)
    }
    const handle = await h.journal.begin('s1', 1, h.workspace)
    for (const path of paths) await write(h, handle, path, `${chunk}y`)
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })

    const baseline = process.memoryUsage()
    let peak = 0
    const sampler = setInterval(() => {
      const usage = process.memoryUsage()
      peak = Math.max(peak, usage.heapUsed + usage.external)
    }, 5)
    try {
      const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
      expect(report.applied).toHaveLength(500)
    } finally {
      clearInterval(sampler)
    }

    const growth = peak - (baseline.heapUsed + baseline.external)
    // Holding every file would cost 500 MiB; the batched planner stays near 8 files.
    expect(growth).toBeLessThan(220 * 1024 * 1024)
  }, 180_000)
})

describe('write-phase conflicts', () => {
  async function threeFilesMidLoopEdit(): Promise<{ h: H; restore: () => void }> {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
      await write(h, handle, 'c.txt', 'c1\n')
    })
    const before = await readFile(join(h.workspace, 'a.txt'), 'utf8')
    void before
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        // The user edits the last path while the undo is restoring the others.
        if (writes === 1) await writeFile(join(h.workspace, 'c.txt'), 'user\n')
        return outcome
      },
    })
    return { h, restore: () => { Object.assign(files, { writeBytes: original }) } }
  }

  it('rolls every restored path back when a conflict appears mid-loop', async () => {
    const { h, restore } = await threeFilesMidLoopEdit()

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    restore()

    expect(report.applied).toEqual([])
    expect(report.conflicts).toEqual([{ path: 'c.txt', reason: 'content-changed' }])
    // a and b are back at the state the turn left them in; c keeps the user's edit.
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b1\n')
    expect(await readFile(join(h.workspace, 'c.txt'), 'utf8')).toBe('user\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    expect(await readUndoRecoveries(h.journalRoot)).toEqual([])
  })

  it('accepts the partial result when the request allows it, then refuses a retry', async () => {
    const { h, restore } = await threeFilesMidLoopEdit()

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true })
    restore()

    expect(report.applied).toEqual([
      { path: 'a.txt', action: 'restored' },
      { path: 'b.txt', action: 'restored' },
    ])
    expect(report.conflicts).toEqual([{ path: 'c.txt', reason: 'content-changed' }])
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['c.txt'] })
    // The consumed turn means a retry reports `already-undone` instead of rediscovering the conflict.
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'already-undone' })
  })
})

describe('plan conflicts and coverage limits', () => {
  async function turnOnceThenEdit(): Promise<H> {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await turn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    // The user edits one planned path; the other still carries the turn's content.
    await writeFile(join(h.workspace, 'b.txt'), 'user\n')
    return h
  }

  async function limitedTurn(maxFilesPerTurn: number, names: readonly string[]): Promise<H> {
    const h = await harness(() => false, { maxFileBytes: CAP, maxFilesPerTurn })
    for (const name of names) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await turn(h, 1, async (handle) => {
      for (const name of names) await write(h, handle, `${name}.txt`, `${name}1\n`)
    })
    return h
  }

  it('restores the paths without conflicts when the request accepts a partial plan', async () => {
    const h = await turnOnceThenEdit()

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true })

    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(report.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('user\n')
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['b.txt'] })
  })

  it('leaves the whole workspace untouched for a plan conflict without partial', async () => {
    const h = await turnOnceThenEdit()

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.applied).toEqual([])
    expect(report.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('refuses a turn that hit a coverage limit unless allowLimited is set', async () => {
    const h = await limitedTurn(1, ['a', 'b'])

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'turn-partial' })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true })

    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b1\n')
  })

  it('keeps partial and allowLimited independent', async () => {
    const h = await limitedTurn(2, ['a', 'b', 'c'])
    await writeFile(join(h.workspace, 'b.txt'), 'user\n')

    // `partial` alone does not admit a limited turn.
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true }))
      .rejects.toMatchObject({ reason: 'turn-partial' })

    // `allowLimited` alone admits the turn but keeps the all-or-nothing rule.
    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true })
    expect(blocked.applied).toEqual([])
    expect(blocked.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()

    // Both together restore the rest and consume the turn as a partial undo.
    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, allowLimited: true, partial: true })
    expect(report.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(report.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('user\n')
    // The path past the file limit was never journaled, so the undo left it alone.
    expect(await readFile(join(h.workspace, 'c.txt'), 'utf8')).toBe('c1\n')
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['b.txt'] })
  })
})

describe('turn blocking and recovery retry', () => {
  it('holds a turn open until the running undo finishes', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        await gate
        return await original(...args)
      },
    })
    const tracker = createInPlaceChangeJournal({
      journal: h.journal,
      readPrior: async target => await readFileState(h.ctx.fs, target, CAP),
      readAfter: async (root, path) => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: root }), CAP),
      claimTurn: async sessionId => await h.undo.claimTurn(sessionId),
    })
    const running = h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    let opened = false
    const opening = tracker.open('s1' as never, 2, h.workspace).then(() => { opened = true })

    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(opened).toBe(false)
    release?.()
    await running
    await opening
    expect(opened).toBe(true)
  })

  it('registers a turn handle before any undo can start after the lock handoff', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let releaseWrite: (() => void) | undefined
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve })
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        await writeGate
        return await original(...args)
      },
    })
    // The journal open stays pending, which holds the turn between the lock
    // handoff and its handle registration for as long as the test needs.
    let releaseBegin: (() => void) | undefined
    const beginGate = new Promise<void>((resolve) => { releaseBegin = resolve })
    const gatedJournal: ChangeJournal = {
      ...h.journal,
      begin: async (sessionId, turnNumber, root) => {
        await beginGate
        return await h.journal.begin(sessionId, turnNumber, root)
      },
    }
    const tracker = createInPlaceChangeJournal({
      journal: gatedJournal,
      readPrior: async target => await readFileState(h.ctx.fs, target, CAP),
      readAfter: async (root, path) => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: root }), CAP),
      claimTurn: async sessionId => await h.undo.claimTurn(sessionId),
    })

    const running = h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    // The opening turn queues on the undo's lock, so the two never interleave.
    const opening = tracker.open('s1' as never, 2, h.workspace)
    releaseWrite?.()
    await running
    await new Promise((resolve) => { setTimeout(resolve, 20) })

    // The undo handed the lock to the opening turn inside its own release, so a
    // request that arrives while the handle is still registering is refused
    // instead of restoring under a turn nothing can see yet.
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 2 }))
      .rejects.toMatchObject({ reason: 'undo-in-progress' })

    releaseBegin?.()
    await opening
    expect(tracker.isInPlace('s1' as never)).toBe(true)
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
  })

  it('finishes a pending recovery instead of reporting undo-in-progress', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await turn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0
    Object.assign(files, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 2 || writes === 3) throw new FsError('busy', 'FS_IO_ERROR')
        return await original(...args)
      },
    })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoApplyError', rollbackFailed: ['a.txt'] })
    Object.assign(files, { writeBytes: original })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report).toMatchObject({ applied: [], conflicts: [], dryRun: false })
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    expect(await h.undo.retryRecovery('s1')).toBeUndefined()
  })
})

describe('conflict retry', () => {
  /** One turn that edits two files the user then changes by hand. */
  async function conflicted(): Promise<H> {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await turn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    await writeFile(join(h.workspace, 'a.txt'), 'hand-a\n')
    await writeFile(join(h.workspace, 'b.txt'), 'hand-b\n')
    const partial = await h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true })
    expect(partial.conflicts.map(conflict => conflict.path)).toEqual(['a.txt', 'b.txt'])
    return h
  }

  it('restores only the reported paths once the user resolves them', async () => {
    const h = await conflicted()
    await writeFile(join(h.workspace, 'b.txt'), 'b1\n')

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true, partial: true })

    expect(report.applied).toEqual([{ path: 'b.txt', action: 'restored' }])
    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('b0\n')
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('hand-a\n')
    expect(await h.journal.read('s1', 1)).toMatchObject({ undone: { mode: 'partial', conflicts: ['a.txt'] } })

    await writeFile(join(h.workspace, 'a.txt'), 'a1\n')
    const finished = await h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true })

    expect(finished.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(finished.conflicts).toEqual([])
    expect(await h.journal.read('s1', 1)).toMatchObject({ undone: { mode: 'all' } })
    expect((await h.journal.read('s1', 1))?.undone?.conflicts).toBeUndefined()
    // The turns stay consumed: a plain undo of the same range still refuses.
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'already-undone' })
  })

  it('stays all-or-nothing unless the caller accepts a partial retry', async () => {
    const h = await conflicted()
    await writeFile(join(h.workspace, 'a.txt'), 'a1\n')

    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true })

    expect(blocked.applied).toEqual([])
    expect(blocked.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect(await readFile(join(h.workspace, 'b.txt'), 'utf8')).toBe('hand-b\n')
    expect(await h.journal.read('s1', 1)).toMatchObject({ undone: { mode: 'partial' } })
  })

  it('rejects a retry over turns no partial undo consumed', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'not-partial' })

    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'not-partial' })
  })

  it('validates the retried range like a fresh undo', async () => {
    const h = await harness()

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 0, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'turn-unknown' })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'not-in-place' })

    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 5, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'turn-unknown' })

    await mkdir(join(h.workspace, 'nested'))
    const other = await h.journal.begin('s1', 2, join(h.workspace, 'nested'))
    await other.seal({ read: async () => ({ kind: 'absent' }) })
    await h.journal.markUndone('s1', 1, { at: 1, mode: 'partial', conflicts: ['a.txt'] })
    await h.journal.markUndone('s1', 2, { at: 1, mode: 'partial', conflicts: ['a.txt'] })
    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'not-in-place' })
  })

  it('finishes a partial marker that lists no conflicts', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await h.journal.markUndone('s1', 1, { at: 1, mode: 'partial' })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true })

    expect(report).toMatchObject({ applied: [], conflicts: [] })
    expect(await h.journal.read('s1', 1)).toMatchObject({ undone: { mode: 'all' } })
  })

  it('rejects a retry over a corrupt turn record', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await turn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await writeFile(join(h.journalRoot, 's1', 'turns', '1.json'), '{not json')

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true }))
      .rejects.toMatchObject({ reason: 'turn-corrupt' })
  })

  it('reports a retry plan without writing under dryRun', async () => {
    const h = await conflicted()
    await writeFile(join(h.workspace, 'a.txt'), 'a1\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b1\n')

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, retryConflicts: true, dryRun: true })

    expect(report).toMatchObject({ dryRun: true, conflicts: [] })
    expect(report.applied).toEqual([
      { path: 'a.txt', action: 'restored', linesAdded: 1, linesRemoved: 1 },
      { path: 'b.txt', action: 'restored', linesAdded: 1, linesRemoved: 1 },
    ])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect(await h.journal.read('s1', 1)).toMatchObject({ undone: { mode: 'partial' } })
  })
})
