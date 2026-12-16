/**
 * The restoration timeline's invariants, measured on a real workspace and a real
 * journal: what an undo registers, what it leaves alone when it does not finish,
 * what a redo reapplies, and that a turn's captured bytes never move.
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
  createChangeJournal,
  UndoApplyError,
  writeUndoRecovery,
  type ChangeJournal,
  type ChangeJournalTurn,
} from '@eddym06/traceagent-workspace-change-journal'
import { readFileState } from '../src/change-journal.ts'
import { createWorkspaceUndo } from '../src/undo.ts'

const contexts: Context[] = []
const homes: string[] = []
const CAP = 4096

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

interface Harness {
  readonly ctx: Context
  readonly workspace: string
  readonly journalRoot: string
  readonly journal: ChangeJournal
  readonly undo: ReturnType<typeof createWorkspaceUndo>
}

async function harness(observed?: { path: string; state: 'present' | 'absent' }[]): Promise<Harness> {
  // The checkpoint store records the canonical root, and `/tmp` IS
  // `/private/tmp` on darwin, so the expectations below must share that
  // identity.
  const home = await realpath(await mkdtemp(join(tmpdir(), 'ta-restoration-')))
  homes.push(home)
  const workspace = join(home, 'ws')
  await mkdir(workspace)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  const journalRoot = join(home, 'journal')
  const journal = await createChangeJournal({ root: journalRoot, limits: { maxFileBytes: CAP } })
  const undo = createWorkspaceUndo({
    journal,
    files: () => ctx.get('fs'),
    maxFileBytes: CAP,
    hasOpenTurn: () => false,
    ...observed === undefined ? {} : {
      observe: (target, state) => { observed.push({ path: ctx.fs.processPath(target), state }) },
    },
  })
  return { ctx, workspace, journalRoot, journal, undo }
}

/** Write one path through the journal so the turn owns its prior state. */
async function change(h: Harness, turn: ChangeJournalTurn, path: string, next: string | null): Promise<void> {
  const target = await h.ctx.fs.resolve(path, { cwd: h.workspace })
  await turn.capture(path, await readFileState(h.ctx.fs, target, CAP))
  if (next === null) await h.ctx.fs.remove(target)
  else await h.ctx.fs.writeText(target, next)
}

/** Record and seal turn `number`: one edited file, one created file. */
async function editedAndCreated(h: Harness, number = 1): Promise<void> {
  await writeFile(join(h.workspace, 'edited.txt'), 'before\n')
  const handle = await h.journal.begin('s1', number, h.workspace)
  await change(h, handle, 'edited.txt', 'after\n')
  await change(h, handle, 'created.txt', 'fresh\n')
  await handle.seal({
    read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
  })
}

async function read(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return undefined
  }
}

describe('an undo registers the state it restored', () => {
  it('names every restored path with the state the turn left, and links the marker', async () => {
    const h = await harness()
    await editedAndCreated(h)

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    expect(report.restorationId).toBe('undo-1-1')
    const [restoration] = await h.journal.restorations('s1')
    expect(restoration).toMatchObject({ id: 'undo-1-1', kind: 'undo', mode: 'all', ofTurn: 1, root: h.workspace })
    // `edited.txt` was rewritten to `after`, `created.txt` was left by the turn.
    const byPath = new Map(restoration?.entries.map(entry => [entry.path, entry.afterHash]))
    expect(byPath.has('edited.txt')).toBe(true)
    expect(byPath.has('created.txt')).toBe(true)
    expect(byPath.get('edited.txt')).toMatch(/^[a-f0-9]{64}$/)
    expect(await read(join(h.workspace, 'created.txt'))).toBeUndefined()
    expect(await read(join(h.workspace, 'edited.txt'))).toBe('before\n')
    expect((await h.journal.read('s1', 1))?.undone?.restorationId).toBe('undo-1-1')
  })

  it('keeps the turn bytes it captured byte for byte across the undo', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const beforeUndo = await h.journal.read('s1', 1)
    const hash = beforeUndo?.entries.find(entry => entry.path === 'edited.txt')?.beforeHash as string
    const blob = await h.journal.readBlob('s1', hash)
    const digest = createHash('sha256').update(blob as Uint8Array).digest('hex')

    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

    const afterUndo = await h.journal.read('s1', 1)
    expect(afterUndo?.entries).toEqual(beforeUndo?.entries)
    const again = await h.journal.readBlob('s1', hash)
    expect(createHash('sha256').update(again as Uint8Array).digest('hex')).toBe(digest)
  })

  it('records the subset a partial undo restored, with its mode', async () => {
    const h = await harness()
    await editedAndCreated(h)
    // A path the user changed after the turn conflicts, so the undo restores the
    // other one and consumes the turn as `partial`.
    await writeFile(join(h.workspace, 'edited.txt'), 'mine\n')

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, partial: true })

    expect(report.conflicts).toEqual([{ path: 'edited.txt', reason: 'content-changed' }])
    expect(report.applied).toEqual([{ path: 'created.txt', action: 'removed' }])
    const [restoration] = await h.journal.restorations('s1')
    expect(restoration?.mode).toBe('partial')
    expect(restoration?.entries.map(entry => entry.path)).toEqual(['created.txt'])
    expect((await h.journal.read('s1', 1))?.undone).toMatchObject({ mode: 'partial', conflicts: ['edited.txt'] })
  })

  it('registers nothing for a per-file undo that leaves the turn pending', async () => {
    const h = await harness()
    await editedAndCreated(h)

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, paths: ['edited.txt'] })

    expect(report.applied).toEqual([{ path: 'edited.txt', action: 'restored' }])
    // The turn is not at its state yet, so claiming a restoration would lie.
    expect(await h.journal.restorations('s1')).toEqual([])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
  })

  it('writes nothing at all on a dry run', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const before = await h.journal.read('s1', 1)

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    expect(report.dryRun).toBe(true)
    expect(await h.journal.restorations('s1')).toEqual([])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    expect(await read(join(h.workspace, 'edited.txt'))).toBe('after\n')
    expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
    expect((await h.journal.read('s1', 1))?.entries).toEqual(before?.entries)
  })

  it('leaves the timeline empty when a write fails and the rollback succeeds', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const files = h.ctx.fs as unknown as Record<string, unknown>
    const saved = files.writeBytes
    // Restoring `edited.txt` back to `before` fails, while the rollback write of
    // the path that was already removed still succeeds.
    files.writeBytes = async (...args: unknown[]) => {
      const bytes = args[1] as Uint8Array
      if (Buffer.from(bytes).toString('utf8') === 'before\n') throw new FsError('no space left on device', 'FS_IO_ERROR')
      // The method needs its receiver: call it on the filesystem instance.
      return await Reflect.apply(saved as (...rest: unknown[]) => Promise<unknown>, files, args)
    }
    try {
      const failure = await h.undo.undo({ sessionId: 's1', fromTurn: 1 }).then(() => undefined, (error: unknown) => error)
      expect(failure).toBeInstanceOf(UndoApplyError)
      expect((failure as UndoApplyError).failed).toEqual(['edited.txt'])
      expect((failure as UndoApplyError).rollbackFailed).toEqual([])
    } finally {
      files.writeBytes = saved
    }
    expect(await h.journal.restorations('s1')).toEqual([])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
    expect(await read(join(h.workspace, 'edited.txt'))).toBe('after\n')
    expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
  })

  it('registers exactly one restoration when a plan is resumed twice', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const record = await h.journal.read('s1', 1)
    const edited = record?.entries.find(entry => entry.path === 'edited.txt')
    // The plan a process leaves when it dies after the workspace bytes were
    // restored but before the marker was written.
    await writeFile(join(h.workspace, 'edited.txt'), 'before\n')
    await rm(join(h.workspace, 'created.txt'))
    const currentHash = await h.journal.storeBlob('s1', new TextEncoder().encode('after\n'))
    const absentHash = null
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [
        { path: 'edited.txt', action: 'restored', targetHash: edited?.beforeHash as string, currentHash },
        { path: 'created.txt', action: 'removed', targetHash: null, currentHash: absentHash },
      ],
      consume: true,
    })

    // The plan is already applied on disk, so resuming skips both writes.
    const conflicts = await h.undo.recoverPending()
    expect(conflicts).toBe(1)
    const restorations = await h.journal.restorations('s1')
    expect(restorations.map(entry => entry.id)).toEqual(['undo-1-1'])
    expect((await h.journal.read('s1', 1))?.undone?.restorationId).toBe('undo-1-1')

    // A second resume of the same plan cannot add a second record.
    await expect(h.undo.retryRecovery('s1')).resolves.toBeUndefined()
    expect((await h.journal.restorations('s1')).map(entry => entry.id)).toEqual(['undo-1-1'])
  })
})

describe('plan measurement and recovery edges', () => {
  it('counts nothing for a created side it cannot measure', async () => {
    const h = await harness()
    const handle = await h.journal.begin('s1', 1, h.workspace)
    const target = await h.ctx.fs.resolve('blob.bin', { cwd: h.workspace })
    await handle.capture('blob.bin', { kind: 'absent' })
    await h.ctx.fs.writeBytes(target, new Uint8Array([0, 1, 2, 3]))
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    // A binary side has no line counts, so the plan reports the action alone.
    expect(report.applied).toEqual([{ path: 'blob.bin', action: 'removed' }])
  })
  it('counts a path the turns deleted as removed lines in a dry run', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'gone.txt'), 'bye\nnow\n')
    const handle = await h.journal.begin('s1', 1, h.workspace)
    await change(h, handle, 'gone.txt', null)
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    // The count comes from `countChangedLines`, the same primitive the undo
    // report and the Files pane use, so this asserts the shared measurement
    // rather than a second definition of it.
    expect(report.applied).toMatchObject([{ path: 'gone.txt', action: 'restored', linesRemoved: 1 }])
  })

  it('reports no counts when the prior bytes are gone or the content is binary', async () => {
    const h = await harness()
    await writeFile(join(h.workspace, 'lost.txt'), 'one\ntwo\n')
    await writeFile(join(h.workspace, 'blob.bin'), 'text\n')
    const handle = await h.journal.begin('s1', 1, h.workspace)
    const lostTarget = await h.ctx.fs.resolve('lost.txt', { cwd: h.workspace })
    await handle.capture('lost.txt', await readFileState(h.ctx.fs, lostTarget, CAP))
    await h.ctx.fs.writeText(lostTarget, 'one\nTWO\n')
    const binTarget = await h.ctx.fs.resolve('blob.bin', { cwd: h.workspace })
    await handle.capture('blob.bin', await readFileState(h.ctx.fs, binTarget, CAP))
    await h.ctx.fs.writeBytes(binTarget, new Uint8Array([0, 1, 2, 3]))
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })
    // The journal loses one prior blob, and the other side cannot be counted.
    const record = await h.journal.read('s1', 1)
    const lostHash = record?.entries.find(entry => entry.path === 'lost.txt')?.beforeHash as string
    await rm(join(h.journal.root, 's1', 'blobs', lostHash))

    const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })

    expect(report.applied).toEqual([
      { path: 'blob.bin', action: 'restored' },
      { path: 'lost.txt', action: 'restored' },
    ])
  })

  it('reuses a restoration when the marker already names it', async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    const record = await h.journal.read('s1', 1)
    const edited = record?.entries.find(entry => entry.path === 'edited.txt')
    const [written] = await h.journal.restorations('s1')
    const afterOf = (path: string): string | null => written?.entries.find(entry => entry.path === path)?.afterHash ?? null
    // The plan a process leaves when it dies after the markers were written but
    // before the plan file was removed: identical targets and identical rollback
    // bytes, so finishing it repeats the same restoration.
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [
        { path: 'created.txt', action: 'removed', targetHash: null, currentHash: afterOf('created.txt') },
        { path: 'edited.txt', action: 'restored', targetHash: edited?.beforeHash as string, currentHash: afterOf('edited.txt') },
      ],
      consume: true,
    })

    await h.undo.recoverPending()

    expect((await h.journal.restorations('s1')).map(entry => entry.id)).toEqual(['undo-1-1'])
  })

  it('finishes an interrupted redo from its plan and keeps a conflict it found', async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    const record = await h.journal.read('s1', 1)
    const editedAfter = record?.entries.find(entry => entry.path === 'edited.txt')?.afterHash as string
    const createdAfter = record?.entries.find(entry => entry.path === 'created.txt')?.afterHash as string
    const currentHash = await h.journal.storeBlob('s1', new TextEncoder().encode('before\n'))
    // A redo plan whose second path is a directory now: the plan finishes the
    // path it can and reports the conflict with `mode: 'partial'`.
    await rm(join(h.workspace, 'edited.txt'), { force: true })
    await mkdir(join(h.workspace, 'edited.txt'))
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [
        { path: 'created.txt', action: 'restored', targetHash: createdAfter, currentHash: null },
        { path: 'edited.txt', action: 'restored', targetHash: editedAfter, currentHash },
      ],
      consume: false,
      kind: 'redo',
    })

    await h.undo.recoverPending()

    expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
    const kinds = (await h.journal.restorations('s1')).map(entry => [entry.kind, entry.mode])
    expect(kinds).toEqual([['undo', 'all'], ['redo', 'partial']])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })

  it('finishes an interrupted redo from its plan', async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    const record = await h.journal.read('s1', 1)
    const editedAfter = record?.entries.find(entry => entry.path === 'edited.txt')?.afterHash as string
    const createdAfter = record?.entries.find(entry => entry.path === 'created.txt')?.afterHash as string
    const currentHash = await h.journal.storeBlob('s1', new TextEncoder().encode('before\n'))
    // A redo plan left behind before it wrote anything.
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [
        { path: 'created.txt', action: 'restored', targetHash: createdAfter, currentHash: null },
        { path: 'edited.txt', action: 'restored', targetHash: editedAfter, currentHash },
      ],
      consume: false,
      kind: 'redo',
    })

    await h.undo.recoverPending()

    expect(await read(join(h.workspace, 'edited.txt'))).toBe('after\n')
    expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
    expect((await h.journal.restorations('s1')).map(entry => entry.kind)).toEqual(['undo', 'redo'])
    expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  })
})

describe('redo', () => {  it('reapplies what the undone turn left and makes the turn undoable again', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })

  const report = await h.undo.redo('s1')

  expect(report.applied.map(file => [file.path, file.action])).toEqual([
    ['created.txt', 'restored'],
    ['edited.txt', 'restored'],
  ])
  expect(report.restorationId).toBe('redo-1-1')
  expect(await read(join(h.workspace, 'edited.txt'))).toBe('after\n')
  expect(await read(join(h.workspace, 'created.txt'))).toBe('fresh\n')
  expect((await h.journal.read('s1', 1))?.undone).toBeUndefined()
  expect((await h.journal.restorations('s1')).map(entry => [entry.id, entry.kind])).toEqual([
    ['undo-1-1', 'undo'],
    ['redo-1-1', 'redo'],
  ])

  // The turn is restorable again, and a second undo registers its own record.
  const undoAgain = await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  expect(undoAgain.restorationId).toBe('undo-1-2')
  expect(await read(join(h.workspace, 'edited.txt'))).toBe('before\n')
})

it('reports nothing to redo when no undo is pending', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await expect(h.undo.redo('s1')).rejects.toMatchObject({ reason: 'nothing-to-redo' })
})

it('reports a restoration whose bytes the journal lost instead of writing a guess', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  await rm(join(h.journal.root, 's1', 'blobs'), { recursive: true, force: true })

  const report = await h.undo.redo('s1')

  expect(report.applied).toEqual([])
  expect(report.conflicts.map(conflict => [conflict.path, conflict.reason])).toEqual([
    ['created.txt', 'redo-unavailable'],
    ['edited.txt', 'redo-unavailable'],
  ])
  expect(await read(join(h.workspace, 'edited.txt'))).toBe('before\n')
})

it('rolls every applied path back when one write fails', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  const files = h.ctx.fs as unknown as Record<string, unknown>
  const saved = files.writeBytes
  let writes = 0
  files.writeBytes = async (...args: unknown[]) => {
    writes += 1
    if (writes === 2) throw new FsError('no space left on device', 'FS_IO_ERROR')
    // The method needs its receiver: call it on the filesystem instance.
    return await Reflect.apply(saved as (...rest: unknown[]) => Promise<unknown>, files, args)
  }
  try {
    await expect(h.undo.redo('s1')).rejects.toBeInstanceOf(UndoApplyError)
  } finally {
    files.writeBytes = saved
  }
  // The undone state survived, and no redo was recorded.
  expect(await read(join(h.workspace, 'edited.txt'))).toBe('before\n')
  expect(await read(join(h.workspace, 'created.txt'))).toBeUndefined()
  expect((await h.journal.restorations('s1')).map(entry => entry.kind)).toEqual(['undo'])
  expect((await h.journal.read('s1', 1))?.undone).toBeDefined()
})

it('skips a path the workspace already holds and refuses one that is no longer a file', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  // One path already carries what the turn left, the other became a directory.
  await writeFile(join(h.workspace, 'created.txt'), 'fresh\n')
  await rm(join(h.workspace, 'edited.txt'), { force: true })
  await mkdir(join(h.workspace, 'edited.txt'))

  const report = await h.undo.redo('s1')

  expect(report.applied).toEqual([])
  expect(report.skipped).toBe(1)
  expect(report.conflicts).toEqual([{ path: 'edited.txt', reason: 'not-a-file' }])
})

it('reports every path a redo wrote as a workspace observation', async () => {
  const observed: { path: string; state: 'present' | 'absent' }[] = []
  const h = await harness(observed)
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  observed.length = 0

  await h.undo.redo('s1')

  expect(observed.sort((left, right) => left.path.localeCompare(right.path, 'en'))).toEqual([
    { path: join(h.workspace, 'created.txt'), state: 'present' },
    { path: join(h.workspace, 'edited.txt'), state: 'present' },
  ])
})

it('keeps the plan when a redo cannot roll itself back', async () => {
  const h = await harness()
  // Two edited paths, so the first one is applied before the second fails and
  // rolling the first back needs a write of its own.
  await writeFile(join(h.workspace, 'a.txt'), 'a-before\n')
  await writeFile(join(h.workspace, 'b.txt'), 'b-before\n')
  const handle = await h.journal.begin('s1', 1, h.workspace)
  await change(h, handle, 'a.txt', 'a-after\n')
  await change(h, handle, 'b.txt', 'b-after\n')
  await handle.seal({
    read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
  })
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  const files = h.ctx.fs as unknown as Record<string, unknown>
  const saved = files.writeBytes
  let writes = 0
  // The first write lands; every later write, including the rollback, fails, so
  // the redo leaves a plan the next load must finish or discard.
  files.writeBytes = async (...args: unknown[]) => {
    writes += 1
    if (writes === 1) return await Reflect.apply(saved as (...rest: unknown[]) => Promise<unknown>, files, args)
    throw new FsError('no space left on device', 'FS_IO_ERROR')
  }
  try {
    const failure = await h.undo.redo('s1').then(() => undefined, (error: unknown) => error)
    expect(failure).toBeInstanceOf(UndoApplyError)
    expect((failure as UndoApplyError).rollbackFailed).toEqual(['a.txt'])
  } finally {
    files.writeBytes = saved
  }
  // The plan stays on disk so a later load can finish it.
  await expect(h.undo.retryRecovery('s1')).resolves.toMatchObject({ resumed: true })
})

it('refuses to redo while another undo holds the lock', async () => {
  const h = await harness()
  await editedAndCreated(h)
  await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
  const release = await h.undo.claimTurn('s1')
  try {
    await expect(h.undo.redo('s1')).rejects.toMatchObject({ reason: 'undo-in-progress' })
  } finally {
    release()
  }
})
})

describe('redo of a path the turn deleted or created', () => {
  it('reapplies a turn that deleted a file by deleting it again', async () => {
    const observed: { path: string; state: 'present' | 'absent' }[] = []
    const h = await harness(observed)
    await writeFile(join(h.workspace, 'gone.txt'), 'bye\n')
    const handle = await h.journal.begin('s1', 1, h.workspace)
    await change(h, handle, 'gone.txt', null)
    await handle.seal({
      read: async path => await readFileState(h.ctx.fs, await h.ctx.fs.resolve(path, { cwd: h.workspace }), CAP),
    })
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    expect(await read(join(h.workspace, 'gone.txt'))).toBe('bye\n')
    observed.length = 0

    const report = await h.undo.redo('s1')

    expect(report.applied).toEqual([{ path: 'gone.txt', action: 'removed' }])
    expect(await read(join(h.workspace, 'gone.txt'))).toBeUndefined()
    expect(observed).toEqual([{ path: join(h.workspace, 'gone.txt'), state: 'absent' }])
  })

  it('recreates a path the user deleted after the undo', async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    // The undo restored `edited.txt`; deleting it makes the redo create it again.
    await rm(join(h.workspace, 'edited.txt'))

    const report = await h.undo.redo('s1')

    expect(report.applied).toEqual([
      { path: 'created.txt', action: 'restored' },
      { path: 'edited.txt', action: 'restored' },
    ])
    expect(await read(join(h.workspace, 'edited.txt'))).toBe('after\n')
  })

  it('names the size that made a path unreadable for the redo', async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    await writeFile(join(h.workspace, 'edited.txt'), 'x'.repeat(CAP + 10))

    const report = await h.undo.redo('s1')

    expect(report.conflicts[0]).toEqual({ path: 'edited.txt', reason: 'too-large', detail: `${CAP + 10} bytes` })
  })
})

describe('timeline', () => {
  it('finishes a pending plan before a redo instead of running it twice', async () => {
    const h = await harness()
    await editedAndCreated(h)
    // A redo with a plan on disk reports the plan's recovery as in-progress work.
    await writeUndoRecovery(h.journalRoot, {
      version: 1,
      sessionId: 's1',
      fromTurn: 1,
      root: h.workspace,
      startedAt: 1,
      files: [],
      consume: true,
    })
    await expect(h.undo.redo('s1')).rejects.toMatchObject({ reason: 'undo-in-progress' })
  })

  it('refuses a redo while a turn is opening its journal', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ta-restoration-open-'))
    homes.push(home)
    const workspace = join(home, 'ws')
    await mkdir(workspace)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    const journal = await createChangeJournal({ root: join(home, 'journal'), limits: { maxFileBytes: CAP } })
    const undo = createWorkspaceUndo({ journal, files: () => ctx.get('fs'), maxFileBytes: CAP, hasOpenTurn: () => true })
    await expect(undo.redo('s1')).rejects.toMatchObject({ reason: 'undo-in-progress' })
  })
  it('treats a backend that raises ENOENT as reporting an absent path', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const files = h.ctx.fs as unknown as Record<string, unknown>
    const saved = files.lstat
    files.lstat = async () => { throw Object.assign(new Error('no such file'), { code: 'ENOENT' }) }
    try {
      // Every path answers absent, so each one reads as changed under the undo
      // instead of crashing the plan.
      const report = await h.undo.undo({ sessionId: 's1', fromTurn: 1, dryRun: true })
      expect(report.applied).toEqual([])
      expect(report.conflicts.length).toBeGreaterThan(0)
      expect(new Set(report.conflicts.map(conflict => conflict.reason))).toEqual(new Set(['content-changed']))
    } finally {
      files.lstat = saved
    }
  })

  it('surfaces a filesystem failure that is not an absent path', async () => {
    const h = await harness()
    await editedAndCreated(h)
    const files = h.ctx.fs as unknown as Record<string, unknown>
    const saved = files.lstat
    files.lstat = async () => { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }) }
    try {
      await expect(h.undo.undo({ sessionId: 's1', fromTurn: 1 })).rejects.toThrow(/permission denied/)
    } finally {
      files.lstat = saved
    }
  })

  // This test journals a turn, undoes it and starts a redo, so it does more file I/O than most here. On the
  // Windows runners it took 348 ms, 409 ms, 836 ms and 2.8 s, and once 6.5 s when the rest of the file also ran
  // about 3x slower (the next test took 605 ms against its usual ~100 ms). Give it 20 s, not the 5 s default.
  it('aborts a redo whose path changed shape between planning and writing', { timeout: 20_000 }, async () => {
    const h = await harness()
    await editedAndCreated(h)
    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    const files = h.ctx.fs as unknown as Record<string, unknown>
    const saved = files.lstat
    let seen = 0
    // Planning probes each path once; the write loop probes again. The second
    // probe of `created.txt` reports a directory, so the redo must abort.
    files.lstat = async (path: string, ...rest: unknown[]) => {
      if (path === 'created.txt') {
        seen += 1
        if (seen >= 2) return { version: 'v', type: 'directory' }
      }
      return await Reflect.apply(saved as (...args: unknown[]) => Promise<unknown>, files, [path, ...rest])
    }
    try {
      await expect(h.undo.redo('s1')).rejects.toBeInstanceOf(UndoApplyError)
    } finally {
      files.lstat = saved
    }
    // Nothing was left half-applied, and no redo was recorded.
    expect((await h.journal.restorations('s1')).map(entry => entry.kind)).toEqual(['undo'])
    expect((await h.journal.read('s1', 1))?.undone).toBeDefined()
  })

  it('reads the turns with their markers and every restoration', async () => {
    const h = await harness()
    await editedAndCreated(h)
    expect(await h.undo.timeline('s1')).toEqual({ turns: [{ turn: 1 }], restorations: [] })

    await h.undo.undo({ sessionId: 's1', fromTurn: 1 })
    const timeline = await h.undo.timeline('s1')
    expect(timeline.turns).toMatchObject([{ turn: 1, undone: { mode: 'all', restorationId: 'undo-1-1' } }])
    expect(timeline.restorations.map(entry => entry.id)).toEqual(['undo-1-1'])
  })

  it('reads an empty timeline for a session with no journal', async () => {
    const h = await harness()
    expect(await h.undo.timeline('s-other')).toEqual({ turns: [], restorations: [] })
  })
})
