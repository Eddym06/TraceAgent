/**
 * Coverage of the undo engine's defensive and recovery branches: mixed roots,
 * forced restores of missing files, rollback of created paths, already-undone
 * markers, recovery conflicts, retry of an unreadable plan, limited turns, and
 * paths that change shape between planning and writing.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { FsError } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'
import {
  createChangeJournal, deleteUndoRecovery, readUndoRecoveries, writeUndoRecovery,
} from '@eddym06/traceagent-workspace-change-journal'
import type { ChangeJournal, ChangeJournalTurn } from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'

const contexts: Context[] = []
const homes: string[] = []
const CAP = 4096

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

/** One workspace observation the undo reported after restoring a path. */
interface Observation {
  readonly state: 'present' | 'absent'
  readonly path: string
}

async function harness(
  openTurn: (sessionId: string) => boolean = () => false,
  limits: { maxBytesPerSession?: number } = {},
  observations?: Observation[],
): Promise<H> {
  // The checkpoint store records the canonical root, and `/tmp` IS
  // `/private/tmp` on darwin, so the expectations below must share that
  // identity.
  const home = await realpath(await mkdtemp(join(tmpdir(), 'ta-undo-cov-')))
  homes.push(home)
  const workspace = join(home, 'ws')
  await mkdir(workspace)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const journalRoot = join(home, 'journal')
  const journal = await createChangeJournal({ root: journalRoot, limits: { maxFileBytes: CAP, ...limits } })
  const undo = createWorkspaceUndo({
    journal,
    files: () => ctx.get('fs'),
    maxFileBytes: CAP,
    hasOpenTurn: openTurn,
    ...observations === undefined ? {} : {
      observe: (target, state) => { observations.push({ state, path: ctx.fs.processPath(target) }) },
    },
  })
  return { ctx, workspace, journalRoot, journal, undo }
}

async function write(h: H, turn: ChangeJournalTurn, path: string, text: string): Promise<void> {
  const target = await h.ctx.fs.resolve(path, { cwd: h.workspace })
  await turn.capture(path, await readFileState(h.ctx.fs, target, CAP))
  await h.ctx.fs.writeText(target, text)
}

async function runTurn(h: H, number: number, body: (handle: ChangeJournalTurn) => Promise<void>, session = 's1'): Promise<void> {
  const handle = await h.journal.begin(session, number, h.workspace)
  await body(handle)
  await handle.seal({
    read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
  })
}

/** Swap one filesystem method for the duration of a callback. */
async function withFs<T>(h: H, patch: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const files = h.ctx.fs as unknown as Record<string, unknown>
  const saved = Object.fromEntries(Object.keys(patch).map(key => [key, files[key]]))
  Object.assign(files, patch)
  try {
    return await work()
  } finally {
    Object.assign(files, saved)
  }
}

describe('selection and judgement edges', () => {
  it('reports every path a restore rewrites as a workspace observation', async () => {
    const observations: Observation[] = []
    const h = await harness(() => false, {}, observations)
    await writeFile(join(h.workspace, 'edited.txt'), 'before\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'edited.txt', 'after\n')
      await write(h, handle, 'created.txt', 'fresh\n')
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(report.applied.map(file => file.path).sort()).toEqual(['created.txt', 'edited.txt'])
    // The restored file reports the bytes now on disk; the removed one reports
    // its absence, which is the frame the Files pane's feed turns into a re-list.
    expect(observations).toEqual([
      { state: 'absent', path: join(h.workspace, 'created.txt') },
      { state: 'present', path: join(h.workspace, 'edited.txt') },
    ])
  })
  it('rejects turns recorded against different workspace roots', async () => {
    const h = await harness()
    const other = join(h.workspace, 'nested')
    await mkdir(other)
    const first = await h.journal.begin('s1', 1, h.workspace)
    await first.seal({ read: async () => ({ kind: 'absent' }) })
    const second = await h.journal.begin('s1', 2, other)
    await second.seal({ read: async () => ({ kind: 'absent' }) })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'not-in-place' })
  })

  it('restores a file the turn modified and the user deleted under force', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await rm(join(h.workspace, 'a.txt'))

    const blocked = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(blocked.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])

    const forced = await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true })
    expect(forced.applied).toEqual([{ path: 'a.txt', action: 'restored' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
  })

  it('reports a path whose prior bytes the journal never stored', async () => {
    const h = await harness(() => false, { maxBytesPerSession: 1 })
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true, allowLimited: true })

    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'prior-unavailable' }])
    expect(report.applied).toEqual([])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })
})

describe('write-phase shape changes', () => {
  it('reports a path that became a directory while the undo was writing', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
      await write(h, handle, 'c.txt', 'c1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0
    const report = await withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        if (writes === 1) {
          await rm(join(h.workspace, 'c.txt'))
          await mkdir(join(h.workspace, 'c.txt'))
        }
        return outcome
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.applied).toEqual([])
    expect(report.conflicts).toEqual([{ path: 'c.txt', reason: 'not-a-file' }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })

  it('rolls back a path it removed when another write fails', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'z.txt'), 'z0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b-made.txt', 'made\n')
      await write(h, handle, 'z.txt', 'z1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    await expect(withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 2) throw new Error('disk full')
        return await original(...args)
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 })))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['z.txt'] })

    expect(await readFile(join(h.workspace, 'b-made.txt'), 'utf8')).toBe('made\n')
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })
})

describe('recovery branches', () => {
  async function oneTurn(): Promise<H> {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'b.txt'), 'b0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    return h
  }

  it('reports a recovery path that became a directory', async () => {
    const h = await oneTurn()
    await rm(join(h.workspace, 'a.txt'))
    await mkdir(join(h.workspace, 'a.txt'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: null }],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['a.txt'] })
  })

  it('ignores a recovery path a third party rewrote', async () => {
    const h = await oneTurn()
    await writeFile(join(h.workspace, 'a.txt'), 'third\n')
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('third\n')
  })

  it('reports a recovery write the backend rejected', async () => {
    const h = await oneTurn()
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    expect(await withFs(h, {
      writeBytes: async () => { throw new Error('busy') },
    }, async () => await h.undo.recoverPending())).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })

  it('tolerates a turn an earlier attempt already marked', async () => {
    const h = await oneTurn()
    await h.journal.markUndone('s1', 1, { at: 1, mode: 'all' })
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
  })

  it('propagates a marker failure that is not an already-undone turn', async () => {
    const h = await oneTurn()
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })
    const journal = h.journal
    const undo = createWorkspaceUndo({
      journal: {
        root: journal.root,
        begin: async (...args) => await journal.begin(...args),
        list: async (...args) => await journal.list(...args),
        read: async (...args) => await journal.read(...args),
        readBlob: async (...args) => await journal.readBlob(...args),
        storeBlob: async (...args) => await journal.storeBlob(...args),
        markUndone: async () => { throw new Error('denied') },
        removeSession: async (...args) => { await journal.removeSession(...args) },
        sweepInterrupted: async () => 0,
        recordRestoration: async record => record,
        restorations: async () => [],
        markRedone: async () => { throw new Error('not used') },
      },
      files: () => h.ctx.get('fs'),
      maxFileBytes: CAP,
      hasOpenTurn: () => false,
    })

    await expect(undo.recoverPending()).rejects.toThrow('denied')
  })

  it('discards an unreadable plan when asked to retry', async () => {
    const h = await oneTurn()
    await mkdir(join(h.journalRoot, 's1', 'undo.json'), { recursive: true })

    expect(await h.undo.retryRecovery('s1')).toMatchObject({ resumed: false, conflicts: [] })

    expect(await readUndoRecoveries(h.journalRoot)).toEqual([])
    await deleteUndoRecovery(h.journalRoot, 's1')
  })
})

describe('abort accounting and recovery reporting', () => {
  it('fails when the rollback after a write-phase conflict also fails', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
      await write(h, handle, 'c.txt', 'c1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    await expect(withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        if (writes === 1) await writeFile(join(h.workspace, 'c.txt'), 'user\n')
        // The rollback of the second applied path fails.
        if (writes === 3) throw new Error('busy')
        return outcome
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 })))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: [], rollbackFailed: ['b.txt'] })

    expect((await readUndoRecoveries(h.journalRoot)).map(entry => entry.sessionId)).toEqual(['s1'])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('never resumes a pending plan during a dry run', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true }))
      .rejects.toMatchObject({ reason: 'undo-in-progress' })

    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
    expect((await readUndoRecoveries(h.journalRoot)).map(entry => entry.sessionId)).toEqual(['s1'])
    await deleteUndoRecovery(h.journalRoot, 's1')
  })

  it('declares the recovery it ran instead of returning an empty report', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.recovered).toEqual({ resumed: true, conflicts: [] })
    expect(report.applied).toEqual([])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
  })
})

describe('backend and recovery edge branches', () => {
  it('reports an unreadable path without a usable backend code', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    const asString = await withFs(h, {
      readBytes: async () => { throw 'nope' },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
    expect(asString.conflicts).toEqual([{ path: 'a.txt', reason: 'unreadable', detail: 'unknown' }])

    const untyped = await withFs(h, {
      readBytes: async () => { throw { code: 42 } },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
    expect(untyped.conflicts).toEqual([{ path: 'a.txt', reason: 'unreadable', detail: 'unknown' }])

    const coded = await withFs(h, {
      readBytes: async () => { throw { code: 'EACCES' } },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
    expect(coded.conflicts).toEqual([{ path: 'a.txt', reason: 'unreadable', detail: 'EACCES' }])
  })

  it('fails when the deployment mounts no filesystem behind the undo', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const undo = createWorkspaceUndo({
      journal: h.journal, files: () => undefined, maxFileBytes: CAP, hasOpenTurn: () => false,
    })

    await expect(undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toThrow('undo requires the filesystem service')
  })

  it('treats a path the backend no longer reports as absent', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    const report = await withFs(h, { stat: async () => undefined },
      async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
  })

  it('reports a resolved target that is not a file', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    const report = await withFs(h, { stat: async () => ({ type: 'directory', version: 1 }) },
      async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'not-a-file' }])
  })

  it('reads a stat without a size as an empty file', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })

    const report = await withFs(h, { stat: async () => ({ type: 'file', version: 1 }) },
      async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.dryRun).toBe(false)
  })

  it('skips a delete whose path vanished after planning when forced', async () => {
    const h = await harness()
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a-made.txt', 'a\n')
      await write(h, handle, 'b-made.txt', 'b\n')
    })
    const files = h.ctx.fs
    const original = files.remove.bind(files)

    const report = await withFs(h, {
      remove: async (...args: Parameters<typeof original>) => {
        await original(...args)
        // The user deletes the second created path while the undo removes the first.
        await rm(join(h.workspace, 'b-made.txt'), { force: true })
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1, force: true }))

    expect(report.applied.map(entry => entry.path)).toEqual(['a-made.txt', 'b-made.txt'])
    await expect(readFile(join(h.workspace, 'b-made.txt'), 'utf8')).rejects.toThrow()
  })

  it('fails when the journal lost the prior bytes', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await rm(join(h.journalRoot, 's1', 'blobs'), { recursive: true, force: true })

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['a.txt'], rollbackFailed: [] })
  })

  it('fails when the journal lost the rollback bytes', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await writeFile(join(h.workspace, 'z.txt'), 'z0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'z.txt', 'z1\n')
    })
    const journal = h.journal
    const undo = createWorkspaceUndo({
      journal: {
        root: journal.root,
        begin: async (...args) => await journal.begin(...args),
        list: async (...args) => await journal.list(...args),
        read: async (...args) => await journal.read(...args),
        storeBlob: async (...args) => await journal.storeBlob(...args),
        // Only the prior bytes survive; the rollback copy is gone.
        readBlob: async (sessionId, hash) => hash === createHash('sha256').update('a0\n').digest('hex')
          ? await journal.readBlob(sessionId, hash)
          : undefined,
        markUndone: async (...args) => await journal.markUndone(...args),
        removeSession: async (...args) => { await journal.removeSession(...args) },
        sweepInterrupted: async () => 0,
        recordRestoration: async record => record,
        restorations: async () => [],
        markRedone: async () => { throw new Error('not used') },
      },
      files: () => h.ctx.get('fs'),
      maxFileBytes: CAP,
      hasOpenTurn: () => false,
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)

    await expect(withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        if ((args[0] as { displayPath: string }).displayPath.endsWith('z.txt')) throw new Error('disk full')
        return await original(...args)
      },
    }, async () => await undo.undo({ sessionId: 's1', fromTurn: 1 })))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['z.txt'], rollbackFailed: ['a.txt'] })
  })

  it('reports a recovery path above the size cap with its size', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeFile(join(h.workspace, 'a.txt'), 'x'.repeat(CAP + 1))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({
      mode: 'partial', conflicts: ['a.txt'],
    })
  })

  it('resumes a removal and a restore of an absent path', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'made.txt', 'made\n')
    })
    const current = await h.journal.storeBlob('s1', Buffer.from('made\n'))
    const back = await h.journal.storeBlob('s1', Buffer.from('back\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [
        // The undo created this path; its current state was absent.
        { path: 'gone.txt', action: 'restored', targetHash: back, currentHash: null },
        // The undo removed this path; its target is absence.
        { path: 'made.txt', action: 'removed', targetHash: null, currentHash: current },
      ],
    })

    expect(await h.undo.recoverPending()).toBe(1)

    expect(await readFile(join(h.workspace, 'gone.txt'), 'utf8')).toBe('back\n')
    await expect(readFile(join(h.workspace, 'made.txt'), 'utf8')).rejects.toThrow()
  })

  it('reports a recovery write that lost the version race', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    const current = await h.journal.storeBlob('s1', Buffer.from('a1\n'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1,
      files: [{ path: 'a.txt', action: 'restored', targetHash: createHash('sha256').update('a0\n').digest('hex'), currentHash: current }],
    })

    expect(await withFs(h, {
      writeBytes: async () => { throw new FsError('moved', 'FS_STALE_VERSION') },
    }, async () => await h.undo.recoverPending())).toBe(1)

    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['a.txt'] })
  })

  it('warns on a dry run that finds conflicts', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'a.txt', 'a1\n') })
    await writeFile(join(h.workspace, 'a.txt'), 'user\n')

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    expect(report.conflicts).toEqual([{ path: 'a.txt', reason: 'content-changed' }])
    expect(report.applied).toEqual([])
  })

  it('stops applying after the first write-phase conflict', async () => {
    const h = await harness()
    for (const name of ['a', 'b', 'c']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await runTurn(h, 1, async (handle) => {
      for (const name of ['a', 'b', 'c']) await write(h, handle, `${name}.txt`, `${name}1\n`)
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    const report = await withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        // The user edits the middle path after the undo wrote the first one.
        if (writes === 1) await writeFile(join(h.workspace, 'b.txt'), 'user\n')
        return outcome
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.applied).toEqual([])
    expect(report.conflicts).toEqual([{ path: 'b.txt', reason: 'content-changed' }])
    expect(await readFile(join(h.workspace, 'c.txt'), 'utf8')).toBe('c1\n')
  })

  it('reports a write-phase shape change with its size', async () => {
    const h = await harness()
    for (const name of ['a', 'b']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    const report = await withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        // The user replaces the pending path with one above the size cap.
        if (writes === 1) await writeFile(join(h.workspace, 'b.txt'), 'x'.repeat(CAP + 1))
        return outcome
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.conflicts).toEqual([{ path: 'b.txt', reason: 'too-large', detail: `${CAP + 1} bytes` }])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })

  it('accepts a path whose version moved but whose bytes did not', async () => {
    const h = await harness()
    for (const name of ['a', 'b']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b.txt', 'b1\n')
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    const report = await withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        const outcome = await original(...args)
        writes += 1
        // Touch the pending path with the content the turn left: the version moves, the bytes do not.
        if (writes === 1) await writeFile(join(h.workspace, 'b.txt'), 'b1\n')
        return outcome
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.conflicts).toEqual([])
    expect(report.applied).toEqual([
      { path: 'a.txt', action: 'restored' },
      { path: 'b.txt', action: 'restored' },
    ])
  })

  it('discards a recovery file whose entries are malformed', async () => {
    const h = await harness()
    const directory = join(h.journalRoot, 's1')
    await mkdir(directory, { recursive: true })
    const base = { version: 1, sessionId: 's1', fromTurn: 1, root: h.workspace, startedAt: 1 }

    await writeFile(join(directory, 'undo.json'), JSON.stringify({ ...base, files: [42] }))
    expect(await readUndoRecoveries(h.journalRoot)).toMatchObject([{ sessionId: 's1', record: undefined }])

    await writeFile(join(directory, 'undo.json'), JSON.stringify({
      ...base,
      files: [{ path: 'a.txt', action: 'sideways', targetHash: null, currentHash: null }],
    }))
    expect(await readUndoRecoveries(h.journalRoot)).toMatchObject([{ sessionId: 's1', record: undefined }])
  })
})

describe('lock and rollback branches', () => {
  it('releases a claimed turn lock idempotently', async () => {
    const h = await harness()

    const release = await h.undo.claimTurn('s1')
    release()
    release()

    // The lock is free again, so a later claim resolves without waiting.
    const again = await h.undo.claimTurn('s1')
    again()
  })

  it('rejects a range that includes a turn still open', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    const open = await h.journal.begin('s1', 1, h.workspace)
    await write(h, open, 'a.txt', 'a1\n')

    await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 }))
      .rejects.toMatchObject({ reason: 'turn-open' })
  })

  it('rolls back a path it recreated when a later write fails', async () => {
    const h = await harness()
    for (const name of ['a', 'd', 'z']) await writeFile(join(h.workspace, `${name}.txt`), `${name}0\n`)
    const handle = await h.journal.begin('s1', 1, h.workspace)
    await write(h, handle, 'a.txt', 'a1\n')
    // The turn deletes d.txt, so the undo has to recreate it.
    const deleted = await h.ctx.fs.resolve('d.txt', { cwd: h.workspace })
    await handle.capture('d.txt', await readFileState(h.ctx.fs, deleted, CAP))
    await h.ctx.fs.remove(deleted)
    await write(h, handle, 'z.txt', 'z1\n')
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })
    const files = h.ctx.fs
    const original = files.writeBytes.bind(files)
    let writes = 0

    await expect(withFs(h, {
      writeBytes: async (...args: Parameters<typeof original>) => {
        writes += 1
        if (writes === 3) throw new Error('disk full')
        return await original(...args)
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 })))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['z.txt'] })

    // The rollback removed the path the undo had just recreated.
    await expect(readFile(join(h.workspace, 'd.txt'), 'utf8')).rejects.toThrow()
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })

  it('refuses a path whose parent directory is a symlink today', async () => {
    const h = await harness()
    await mkdir(join(h.workspace, 'dir'))
    await writeFile(join(h.workspace, 'dir', 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => { await write(h, handle, 'dir/a.txt', 'a1\n') })

    // Windows without elevation cannot create a symlink, so the probe reports one.
    const report = await withFs(h, {
      lstat: async (path: string) => path === 'dir' ? { version: 'symlink', type: 'symlink' } : undefined,
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true }))

    expect(report.conflicts).toEqual([{ path: 'dir/a.txt', reason: 'symlink' }])
    expect(report.applied).toEqual([])
    expect(await readFile(join(h.workspace, 'dir', 'a.txt'), 'utf8')).toBe('a1\n')
  })
})

describe('sandboxed filesystem', () => {
  /**
   * The server mounts a sandboxed filesystem whose deployment default is `read-only`.
   * A restore write that carries no policy of its own belongs to no session, so that
   * default rejects it; emulate the same rule: only a `workspace-write` policy rooted
   * at the turn's workspace may mutate.
   */
  function sandboxed(h: H, onRemove?: (path: string) => void): Record<string, unknown> {
    const files = h.ctx.fs
    const write = files.writeBytes.bind(files)
    const remove = files.remove.bind(files)
    const allowed = (policy: unknown): boolean => {
      const given = policy as { mode?: string; workspaceRoot?: string } | undefined
      return given?.mode === 'workspace-write' && given.workspaceRoot === h.workspace
    }
    return {
      writeBytes: async (...args: Parameters<typeof write>) => {
        if (!allowed(args[4])) throw new FsError('file access denied under read-only mode', 'FS_SANDBOX_DENIED')
        return await write(...args)
      },
      remove: async (...args: Parameters<typeof remove>) => {
        if (!allowed(args[3])) throw new FsError('file access denied under read-only mode', 'FS_SANDBOX_DENIED')
        onRemove?.((args[0] as { displayPath: string }).displayPath)
        await remove(...args)
      },
    }
  }

  it('restores and removes files under a read-only deployment default', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b-made.txt', 'b\n')
    })

    const report = await withFs(h, sandboxed(h), async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 }))

    expect(report.conflicts).toEqual([])
    expect(report.applied).toEqual([
      { path: 'a.txt', action: 'restored' },
      { path: 'b-made.txt', action: 'removed' },
    ])
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a0\n')
    await expect(readFile(join(h.workspace, 'b-made.txt'), 'utf8')).rejects.toThrow()
  })

  it('rolls back under the same restore policy when a later write fails', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'a.txt'), 'a0\n')
    await runTurn(h, 1, async (handle) => {
      await write(h, handle, 'a.txt', 'a1\n')
      await write(h, handle, 'b-made.txt', 'b\n')
    })
    const guarded = sandboxed(h)
    const remove = guarded.remove as (...args: unknown[]) => Promise<void>

    await expect(withFs(h, {
      ...guarded,
      remove: async (...args: unknown[]) => {
        await remove(...args)
        throw new Error('disk full')
      },
    }, async () => await h.undo.undo({ sessionId: 's1', fromTurn: 1 })))
      .rejects.toMatchObject({ name: 'UndoApplyError', failed: ['b-made.txt'], rollbackFailed: [] })

    // The rollback rewrote a.txt under the same policy, so the workspace is as the turn left it.
    expect(await readFile(join(h.workspace, 'a.txt'), 'utf8')).toBe('a1\n')
  })
})
