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

/** Mount fs-local, subprocess-local, the gateway, and optionally one journal. */
async function harness(
  config: Config = {},
  journal?: ChangeJournal,
): Promise<{ root: string; git: WorkspaceGit }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-source-'))
  roots.push(root)
  const ctx: Context = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  if (journal !== undefined) ctx.provide('workspaceChangeJournal', journal)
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
