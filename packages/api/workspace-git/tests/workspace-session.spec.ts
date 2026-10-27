import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceFileScope } from '@eddym06/traceagent-api-workspace-files'
import type { ChangeJournal, JournalEntry, JournalTurnRecord } from '@eddym06/traceagent-workspace-change-journal'
import type { CheckpointManifest, CheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import type { BranchView, BranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import WorkspaceGit, { type Config } from '../src/index.ts'

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** A workspace-file scope for a directory, as the wire lookup would hand the gateway. */
function scopeFor(root: string): WorkspaceFileScope {
  return { sessionId: 'session-under-test' as SessionId, workspaceRoot: root }
}

/** One journaled turn: the paths it touched, with the bytes each held before it. */
function turn(index: number, root: string, files: Record<string, string | null>): JournalTurnRecord {
  const entries: JournalEntry[] = Object.entries(files).map(([path, content]) => ({
    path,
    existedBefore: content !== null,
    ...content === null ? {} : { beforeHash: `before:${path}` },
    size: content?.length ?? 0,
  }))
  return { version: 1, sessionId: 'session-under-test', root, turn: index, startedAt: index, entries, sealed: true, limits: [] }
}

/**
 * A journal whose turns are authored by the test and whose prior bytes live in
 * memory, so the source sees exactly what a real in-place turn would record.
 * @param turns - the recorded turns, newest last.
 * @param prior - prior content by the hash each entry names.
 * @returns the journal face the service reads.
 */
function fakeJournal(turns: readonly JournalTurnRecord[], prior: Record<string, string>): ChangeJournal {
  const blobs = new Map(Object.entries(prior).map(([hash, text]) => [hash, Buffer.from(text, 'utf8')]))
  return {
    root: 'unused',
    list: async () => turns,
    readBlob: async (_sessionId: string, hash: string) => blobs.get(hash),
  } as unknown as ChangeJournal
}

/** Host faces a Session's isolated copy arrives through, authored by the test. */
interface IsolatedFaces {
  readonly view?: BranchView
  readonly manifests?: readonly CheckpointManifest[]
  readonly blobs?: Record<string, string>
  /** Overrides `view` resolution, for a registry that refuses the session. */
  readonly getView?: () => Promise<BranchView | undefined>
}

/**
 * One captured baseline: the paths a turn started with, keyed by the digest
 * each file's bytes hash to.
 * @param capturedAt - capture time, which orders baselines oldest first.
 * @param root - absolute root the baseline describes.
 * @param files - path-to-content pairs, or `null` for a directory entry.
 * @returns the manifest the store would list.
 */
function manifest(capturedAt: number, root: string, files: Record<string, string | null>): CheckpointManifest {
  return {
    id: `manifest-${capturedAt}`,
    branchId: 'session-under-test',
    sessionId: 'session-under-test',
    capturedAt,
    captureNodeModules: false,
    roots: [{
      root,
      generation: 'generation',
      entries: Object.entries(files).map(([path, content]) => content === null
        ? { path, kind: 'dir' as const, executable: false, readonly: false }
        : { path, kind: 'file' as const, hash: `hash:${content}`, size: content.length, executable: false, readonly: false }),
    }],
  }
}

/**
 * Mount fs-local, subprocess-local, the gateway, and optionally one journal.
 * @param config - deployment caps for the service under test.
 * @param journal - the in-place journal face, when the test supplies one.
 * @param isolated - the registry and store faces an isolated copy arrives through.
 * @returns the workspace root the scope points at, and the service.
 */
async function harness(
  config: Config = {},
  journal?: ChangeJournal,
  isolated?: IsolatedFaces,
): Promise<{ root: string; git: WorkspaceGit }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-source-'))
  roots.push(root)
  const ctx: Context = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  if (journal !== undefined) ctx.provide('workspaceChangeJournal', journal)
  if (isolated !== undefined) {
    const blobs = new Map(Object.entries(isolated.blobs ?? {})
      .map(([hash, text]) => [hash, Buffer.from(text, 'utf8')]))
    ctx.provide('workspaceBranchViews', {
      get: isolated.getView ?? (async () => isolated.view),
    } as unknown as BranchViewRegistry)
    ctx.provide('workspaceCheckpointStore', {
      list: async () => [...isolated.manifests ?? []],
      blob: async (hash: string) => blobs.get(hash),
    } as unknown as CheckpointStore)
  }
  await ctx.plugin(WorkspaceGit, config)
  return { root, git: ctx.get('workspaceGit') as WorkspaceGit }
}

describe('WorkspaceGit.sessionStatus', () => {
  it('reports unavailable when this deployment journals nothing', async () => {
    const { root, git } = await harness()
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: false, entries: [], truncated: false })
  })

  it('reports what the session created, modified, and deleted, with measured counts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-status-'))
    roots.push(root)
    await writeFile(join(root, 'edited.txt'), 'one\nTWO\nthree\n')
    await writeFile(join(root, 'fresh.txt'), 'brand\nnew\n')
    const journal = fakeJournal(
      [turn(1, root, { 'edited.txt': 'one\ntwo\nthree\n', 'gone.txt': 'bye\n', 'fresh.txt': null })],
      { 'before:edited.txt': 'one\ntwo\nthree\n', 'before:gone.txt': 'bye\n' },
    )
    const { git } = await harness({}, journal)

    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status).toMatchObject({ available: true, root, truncated: false })
    expect(status.entries).toEqual([
      { path: 'edited.txt', kind: 'modified', linesAdded: 1, linesRemoved: 1 },
      { path: 'fresh.txt', kind: 'added', linesAdded: 2, linesRemoved: 0 },
      { path: 'gone.txt', kind: 'deleted', linesAdded: 0, linesRemoved: 1 },
    ])
  })

  it('drops a path the session returned to its original bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-revert-'))
    roots.push(root)
    await writeFile(join(root, 'back.txt'), 'same\n')
    const journal = fakeJournal([turn(1, root, { 'back.txt': 'same\n' })], { 'before:back.txt': 'same\n' })
    const { git } = await harness({}, journal)
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.entries).toEqual([])
  })

  it('reports one rename when a removed and an added path carry identical bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-rename-'))
    roots.push(root)
    await writeFile(join(root, 'moved.txt'), 'body\n')
    const journal = fakeJournal(
      [turn(1, root, { 'old.txt': 'body\n', 'moved.txt': null })],
      { 'before:old.txt': 'body\n' },
    )
    const { git } = await harness({}, journal)
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.entries).toEqual([{ path: 'moved.txt', kind: 'renamed', from: 'old.txt' }])
  })

  it('omits counts for a binary change and skips a path whose prior bytes are gone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-binary-'))
    roots.push(root)
    await writeFile(join(root, 'blob.bin'), Buffer.from([0, 1, 2]))
    const journal = fakeJournal(
      [turn(1, root, { 'blob.bin': 'text\n', 'lost.txt': 'gone\n' })],
      // `lost.txt`'s prior blob is missing, so the source cannot compare it.
      { 'before:blob.bin': 'text\n' },
    )
    const { git } = await harness({}, journal)
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.entries).toEqual([{ path: 'blob.bin', kind: 'modified' }])
  })

  it('caps the entry list and reports the cut', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-cap-'))
    roots.push(root)
    await writeFile(join(root, 'a.txt'), 'a2\n')
    await writeFile(join(root, 'b.txt'), 'b2\n')
    const journal = fakeJournal(
      [turn(1, root, { 'a.txt': 'a1\n', 'b.txt': 'b1\n' })],
      { 'before:a.txt': 'a1\n', 'before:b.txt': 'b1\n' },
    )
    const { git } = await harness({ maxEntries: 1 }, journal)
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.entries).toHaveLength(1)
    expect(status.truncated).toBe(true)
  })

  it('ignores turns recorded against another workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-other-'))
    roots.push(root)
    await writeFile(join(root, 'mine.txt'), 'changed\n')
    const journal = fakeJournal(
      [turn(1, join(root, 'elsewhere'), { 'mine.txt': 'was\n' })],
      { 'before:mine.txt': 'was\n' },
    )
    const { git } = await harness({}, journal)
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status).toMatchObject({ available: true, entries: [] })
  })
})

describe('WorkspaceGit.sessionStatus for an isolated copy', () => {
  it('reports what the copy added, modified, and deleted against its first baseline', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-original-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-view-'))
    roots.push(view)
    await writeFile(join(view, 'edited.txt'), 'one\nTWO\nthree\n')
    await writeFile(join(view, 'fresh.txt'), 'brand\nnew\n')
    await mkdir(join(view, 'nested/deeper'), { recursive: true })
    await writeFile(join(view, 'nested/deeper/deep.txt'), 'same\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, {
        'edited.txt': 'one\ntwo\nthree\n', 'gone.txt': 'bye\n', 'nested/deeper/deep.txt': 'same\n', nested: null,
      })],
      blobs: { 'hash:one\ntwo\nthree\n': 'one\ntwo\nthree\n', 'hash:bye\n': 'bye\n', 'hash:same\n': 'same\n' },
    })

    const status = await git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000))
    expect(status).toMatchObject({ available: true, root: original, truncated: false })
    expect(status.entries).toEqual([
      { path: 'edited.txt', kind: 'modified', linesAdded: 1, linesRemoved: 1 },
      { path: 'fresh.txt', kind: 'added', linesAdded: 2, linesRemoved: 0 },
      { path: 'gone.txt', kind: 'deleted', linesAdded: 0, linesRemoved: 1 },
    ])
  })

  it('keeps the oldest baseline of a path a later turn captured again', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-oldest-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-oldest-view-'))
    roots.push(view)
    await writeFile(join(view, 'twice.txt'), 'third\n')
    const older = manifest(1, view, { 'twice.txt': 'first\n' })
    // A manifest may list several roots; only the one naming this copy speaks for it.
    older.roots.push({ root: join(original, 'other'), generation: 'generation', entries: [] })
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      // Listed newest first: the second turn's baseline must not displace the first.
      manifests: [manifest(2, view, { 'twice.txt': 'second\n' }), older],
      blobs: { 'hash:second\n': 'second\n', 'hash:first\n': 'first\n' },
    })
    const status = await git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000))
    expect(status.entries).toEqual([{ path: 'twice.txt', kind: 'modified', linesAdded: 1, linesRemoved: 1 }])
  })

  it('walks the copy without the directories it never holds', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-skip-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-skip-view-'))
    roots.push(view)
    await mkdir(join(view, 'node_modules'))
    await writeFile(join(view, 'node_modules/dep.js'), 'x\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, {})],
    })
    await expect(git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
  })

  it('falls back to the journal once the copy is applied and dropped', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-isolated-applied-'))
    roots.push(root)
    await writeFile(join(root, 'edited.txt'), 'one\nTWO\n')
    const journal = fakeJournal([turn(1, root, { 'edited.txt': 'one\ntwo\n' })], { 'before:edited.txt': 'one\ntwo\n' })
    const { git } = await harness({}, journal, { getView: async () => undefined })
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [{ path: 'edited.txt', kind: 'modified' }] })
  })

  it('falls back to the journal when the registry refuses the session', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-isolated-refused-'))
    roots.push(root)
    await writeFile(join(root, 'edited.txt'), 'one\nTWO\n')
    const journal = fakeJournal([turn(1, root, { 'edited.txt': 'one\ntwo\n' })], { 'before:edited.txt': 'one\ntwo\n' })
    const { git } = await harness({}, journal, {
      getView: async () => { throw new Error('workspace branch view does not match session session-under-test') },
    })
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [{ path: 'edited.txt', kind: 'modified' }] })
  })

  it('reports nothing when the copy has no captured baseline', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-empty-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-empty-view-'))
    roots.push(view)
    await writeFile(join(view, 'fresh.txt'), 'new\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
    })
    await expect(git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: false, entries: [], truncated: false })
  })

  it('ignores a baseline captured for another root', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-other-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-other-view-'))
    roots.push(view)
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, join(original, 'elsewhere'), { 'edited.txt': 'was\n' })],
      blobs: { 'hash:was\n': 'was\n' },
    })
    await expect(git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: false, entries: [], truncated: false })
  })

  it('leaves a path whose baseline bytes are gone out of the report', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-nobytes-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-nobytes-view-'))
    roots.push(view)
    await writeFile(join(view, 'edited.txt'), 'one\nTWO\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, { 'edited.txt': 'one\ntwo\n' })],
    })
    await expect(git.sessionStatus(scopeFor(original), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
  })
})

describe('WorkspaceGit.sessionDiff for an isolated copy', () => {
  it('renders the patch between the baseline bytes and the copy', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-view-'))
    roots.push(view)
    await writeFile(join(view, 'app.ts'), 'one\nTWO\nthree\nfour\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, { 'app.ts': 'one\ntwo\nthree\n' })],
      blobs: { 'hash:one\ntwo\nthree\n': 'one\ntwo\nthree\n' },
    })
    const diff = await git.sessionDiff(scopeFor(original), 'app.ts', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ available: true, path: 'app.ts', kind: 'text', added: 2, removed: 1 })
    expect(diff.patch).toContain('-two')
    expect(diff.patch).toContain('+TWO')
  })

  it('reports a created path against an empty side', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-added-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-added-view-'))
    roots.push(view)
    await writeFile(join(view, 'new.txt'), 'a\nb\n')
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, {})],
    })
    const diff = await git.sessionDiff(scopeFor(original), 'new.txt', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ kind: 'added', added: 2, removed: 0 })
    expect(diff.patch).toContain('--- /dev/null')
  })

  it('answers unchanged for a baseline entry that recorded no digest', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-nohash-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-nohash-view-'))
    roots.push(view)
    await writeFile(join(view, 'edited.txt'), 'one\nTWO\n')
    const baseline = manifest(1, view, {})
    baseline.roots[0]?.entries.push({ path: 'edited.txt', kind: 'file', executable: false, readonly: false })
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [baseline],
    })
    await expect(git.sessionDiff(scopeFor(original), 'edited.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })

  it('answers unchanged for a path the copy does not hold', async () => {
    const original = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-unknown-'))
    roots.push(original)
    const view = await mkdtemp(join(tmpdir(), 'dsh-isolated-diff-unknown-view-'))
    roots.push(view)
    const { git } = await harness({}, undefined, {
      view: { branchId: 'session-under-test', sessionId: 'session-under-test', physicalRoot: view, logicalRoot: original },
      manifests: [manifest(1, view, {})],
    })
    await expect(git.sessionDiff(scopeFor(original), 'unknown.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })
})

describe('WorkspaceGit.sessionDiff', () => {
  it('renders the patch between the journal bytes and the file, with its counts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-diff-'))
    roots.push(root)
    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'src/app.ts'), 'one\nTWO\nthree\nfour\n')
    const journal = fakeJournal(
      [turn(1, root, { 'src/app.ts': 'one\ntwo\nthree\n' })],
      { 'before:src/app.ts': 'one\ntwo\nthree\n' },
    )
    const { git } = await harness({}, journal)

    const diff = await git.sessionDiff(scopeFor(root), 'src/app.ts', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ available: true, path: 'src/app.ts', kind: 'text', added: 2, removed: 1, truncated: false })
    expect(diff.patch).toBe([
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,3 +1,4 @@',
      ' one',
      '-two',
      '+TWO',
      ' three',
      '+four',
      '',
    ].join('\n'))
  })

  it('keeps the unchanged tail as context when a middle line changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-middle-'))
    roots.push(root)
    await writeFile(join(root, 'list.txt'), 'alpha\nBETA\ngamma\ndelta\n')
    const journal = fakeJournal(
      [turn(1, root, { 'list.txt': 'alpha\nbeta\ngamma\ndelta\n' })],
      { 'before:list.txt': 'alpha\nbeta\ngamma\ndelta\n' },
    )
    const { git } = await harness({}, journal)

    const diff = await git.sessionDiff(scopeFor(root), 'list.txt', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ kind: 'text', added: 1, removed: 1 })
    expect(diff.patch).toBe([
      'diff --git a/list.txt b/list.txt',
      '--- a/list.txt',
      '+++ b/list.txt',
      '@@ -1,4 +1,4 @@',
      ' alpha',
      '-beta',
      '+BETA',
      ' gamma',
      ' delta',
      '',
    ].join('\n'))
  })

  it('reports a created file against an empty side', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-created-'))
    roots.push(root)
    await writeFile(join(root, 'new.txt'), 'a\nb\n')
    const journal = fakeJournal([turn(1, root, { 'new.txt': null })], {})
    const { git } = await harness({}, journal)
    const diff = await git.sessionDiff(scopeFor(root), 'new.txt', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ kind: 'added', added: 2, removed: 0 })
    expect(diff.patch).toContain('--- /dev/null')
  })

  it('reports a binary change without a patch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-bin-'))
    roots.push(root)
    await writeFile(join(root, 'blob.bin'), Buffer.from([0, 9, 9]))
    const journal = fakeJournal([turn(1, root, { 'blob.bin': 'x\n' })], { 'before:blob.bin': 'x\n' })
    const { git } = await harness({}, journal)
    await expect(git.sessionDiff(scopeFor(root), 'blob.bin', AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: true, path: 'blob.bin', kind: 'binary', patch: '', added: 0, removed: 0, truncated: false })
  })

  it('answers unchanged for a path the session never journaled', async () => {
    const { root, git } = await harness({}, fakeJournal([], {}))
    await expect(git.sessionDiff(scopeFor(root), 'unknown.txt', AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: true, path: 'unknown.txt', kind: 'unchanged', patch: '', added: 0, removed: 0, truncated: false })
  })

  it('cuts a patch past the configured byte cap and reports it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-cut-'))
    roots.push(root)
    await writeFile(join(root, 'long.txt'), 'changed\n'.repeat(40))
    const journal = fakeJournal(
      [turn(1, root, { 'long.txt': 'start\n' })],
      { 'before:long.txt': 'start\n' },
    )
    const { git } = await harness({ maxDiffBytes: 120 }, journal)
    const diff = await git.sessionDiff(scopeFor(root), 'long.txt', AbortSignal.timeout(30_000))
    expect(diff.truncated).toBe(true)
    expect(Buffer.byteLength(diff.patch, 'utf8')).toBeLessThanOrEqual(120)
  })

  it('requires a path', async () => {
    const { root, git } = await harness({}, fakeJournal([], {}))
    await expect(git.sessionDiff(scopeFor(root), '', AbortSignal.timeout(30_000)))
      .rejects.toMatchObject({ code: 'gateway/bad-request' })
  })

  it('reports unavailable when this deployment journals nothing', async () => {
    const { root, git } = await harness()
    await expect(git.sessionDiff(scopeFor(root), 'a.txt', AbortSignal.timeout(30_000)))
      .resolves.toEqual({ available: false, path: 'a.txt', kind: 'unchanged', patch: '', added: 0, removed: 0, truncated: false })
  })

  it('answers unchanged when the prior bytes are no longer stored', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-noprior-'))
    roots.push(root)
    await writeFile(join(root, 'gone.txt'), 'now\n')
    const journal = fakeJournal([turn(1, root, { 'gone.txt': 'was\n' })], {})
    const { git } = await harness({}, journal)
    await expect(git.sessionDiff(scopeFor(root), 'gone.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })

  it('answers unchanged for a file the turns created and then removed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-created-gone-'))
    roots.push(root)
    const journal = fakeJournal([turn(1, root, { 'temporary.txt': null })], {})
    const { git } = await harness({}, journal)
    await expect(git.sessionDiff(scopeFor(root), 'temporary.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })

  it('reports a binary prior side without a patch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-prior-bin-'))
    roots.push(root)
    await writeFile(join(root, 'blob.bin'), 'text\n')
    const journal = fakeJournal([turn(1, root, { 'blob.bin': 'x' })], { 'before:blob.bin': 'x' })
    // The stored prior bytes carry a NUL, so the comparison is not a text one.
    const binaryJournal = {
      ...journal,
      readBlob: async () => Buffer.from([0, 1, 2]),
    } as unknown as ChangeJournal
    const { git } = await harness({}, binaryJournal)
    await expect(git.sessionDiff(scopeFor(root), 'blob.bin', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'binary', patch: '' })
  })

  it('renders a deletion against an empty right side', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-deleted-'))
    roots.push(root)
    const journal = fakeJournal([turn(1, root, { 'removed.txt': 'gone\nnow\n' })], { 'before:removed.txt': 'gone\nnow\n' })
    const { git } = await harness({}, journal)
    const diff = await git.sessionDiff(scopeFor(root), 'removed.txt', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ kind: 'text', added: 0, removed: 2 })
    expect(diff.patch).toContain('+++ /dev/null')
    expect(diff.patch).toContain('-gone')
  })

  it('leaves a path the turns created and then removed out of the report', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-created-gone-status-'))
    roots.push(root)
    const journal = fakeJournal([turn(1, root, { 'temporary.txt': null })], {})
    const { git } = await harness({}, journal)
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
  })

  it('leaves a path that is not a regular file alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-dir-'))
    roots.push(root)
    await mkdir(join(root, 'folder'))
    const journal = fakeJournal([turn(1, root, { folder: 'was a file\n' })], { 'before:folder': 'was a file\n' })
    const { git } = await harness({}, journal)
    // A directory where the journal recorded a file reports nothing rather than a guess.
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
    await expect(git.sessionDiff(scopeFor(root), 'folder', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })

  it('leaves a file past the read cap alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-big-'))
    roots.push(root)
    await writeFile(join(root, 'big.txt'), 'x'.repeat(200))
    const journal = fakeJournal([turn(1, root, { 'big.txt': 'small\n' })], { 'before:big.txt': 'small\n' })
    const { git } = await harness({ maxSessionReadBytes: 64 }, journal)
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
    await expect(git.sessionDiff(scopeFor(root), 'big.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'unchanged', patch: '' })
  })

  it('leaves a path the host cannot stat alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-blocked-'))
    roots.push(root)
    await writeFile(join(root, 'blocked'), 'a file, not a directory\n')
    // `blocked/child.txt` resolves through a file, so the read fails instead of
    // answering absent, and the source keeps the path out of the report.
    const journal = fakeJournal([turn(1, root, { 'blocked/child.txt': 'was\n' })], { 'before:blocked/child.txt': 'was\n' })
    const { git } = await harness({}, journal)
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
  })

  it('reports a patch the writer refuses as truncated', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-lines-'))
    roots.push(root)
    await writeFile(join(root, 'huge.txt'), 'line\n'.repeat(20_001))
    const journal = fakeJournal([turn(1, root, { 'huge.txt': 'small\n' })], { 'before:huge.txt': 'small\n' })
    const { git } = await harness({ maxSessionReadBytes: 8 * 1024 * 1024 }, journal)
    await expect(git.sessionDiff(scopeFor(root), 'huge.txt', AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ kind: 'text', patch: '', truncated: true })
  })
})

describe('WorkspaceGit.sessionStatus over several recorded turns', () => {
  it('compares against the oldest turn and stops when the caller cancelled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-turns-'))
    roots.push(root)
    await writeFile(join(root, 'twice.txt'), 'third\n')
    const journal = fakeJournal(
      [
        turn(1, root, { 'twice.txt': 'first\n' }),
        turn(2, root, { 'twice.txt': 'second\n' }),
      ],
      { 'before:twice.txt': 'first\n' },
    )
    const { git } = await harness({}, journal)
    // The baseline is the first turn's prior bytes, so the whole session reads as one change.
    const status = await git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.entries).toEqual([{ path: 'twice.txt', kind: 'modified', linesAdded: 1, linesRemoved: 1 }])

    const cancelled = AbortSignal.abort()
    await expect(git.sessionStatus(scopeFor(root), cancelled)).resolves.toEqual({
      available: true, root, entries: [], truncated: false,
    })
  })

  it('skips a path whose prior capture recorded no bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-session-nohash-'))
    roots.push(root)
    await writeFile(join(root, 'limited.txt'), 'now\n')
    const journal = fakeJournal(
      [{ ...turn(1, root, {}), entries: [{ path: 'limited.txt', existedBefore: true, size: 3 }] }],
      {},
    )
    const { git } = await harness({}, journal)
    await expect(git.sessionStatus(scopeFor(root), AbortSignal.timeout(30_000)))
      .resolves.toMatchObject({ available: true, entries: [] })
  })
})
