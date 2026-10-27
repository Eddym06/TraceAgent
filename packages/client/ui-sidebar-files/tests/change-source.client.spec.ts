/**
 * The Files pane's change-source seam: the two shipped sources and the composite
 * that chooses between them.
 *
 * What each source is allowed to keep is the contract here — the overlay carries
 * categories always and line counts only when the source measured them — and so
 * is the composite's rule: Git when it can describe the workspace, the Session
 * journal when it cannot, and the same source for the patch of every path that
 * overlay showed.
 */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceFileWatchFrame } from '@eddym06/traceagent-api-workspace-files/types'
import { combinedChangeSource, createChangeStream, gitChangeSource, sessionChangeSource } from '../src/client/change-source.ts'
import type { ChangeSourceRemote } from '../src/client/change-source.ts'

const SESSION = 's-1' as SessionId
const SIGNAL = new AbortController().signal

const DIFF = {
  available: true,
  path: 'src/a.ts',
  kind: 'text',
  patch: '@@ -1 +1 @@\n-old\n+new\n',
  added: 1,
  removed: 1,
  truncated: false,
} as const

const GIT_STATUS = {
  ok: true as const,
  value: {
    available: true,
    entries: [
      { path: 'src/a.ts', kind: 'modified' as const, staged: false, index: ' ', worktree: 'M' },
      { path: 'new.ts', kind: 'untracked' as const, staged: false, index: '?', worktree: '?' },
    ],
    truncated: false,
  },
}

const GIT_UNAVAILABLE = { ok: true as const, value: { available: false, entries: [], truncated: false } }

const SESSION_STATUS = {
  ok: true as const,
  value: {
    available: true,
    root: '/work/app',
    entries: [
      { path: 'a.txt', kind: 'added' as const, linesAdded: 2, linesRemoved: 0 },
      { path: 'b.txt', kind: 'modified' as const, linesAdded: 1, linesRemoved: 1 },
      { path: 'c.bin', kind: 'modified' as const },
    ],
    truncated: false,
  },
}

/** A Remote face whose Git and Session namespace methods the spec scripts. */
function remote(overrides: {
  status?: unknown
  diff?: unknown
  sessionStatus?: unknown
  sessionDiff?: unknown
  changes?: unknown
}): ChangeSourceRemote {
  const frames = (async function* (): AsyncGenerator<WorkspaceFileWatchFrame> { /* ends at once */ })()
  const git = {
    status: overrides.status ?? vi.fn(async () => GIT_STATUS),
    diff: overrides.diff ?? vi.fn(async () => ({ ok: true, value: DIFF })),
    sessionStatus: overrides.sessionStatus ?? vi.fn(async () => SESSION_STATUS),
    sessionDiff: overrides.sessionDiff ?? vi.fn(async () => ({ ok: true, value: DIFF })),
  }
  const files = { changes: overrides.changes ?? vi.fn(() => frames) }
  return { workspaceFiles: files, workspaceGit: git } as unknown as ChangeSourceRemote
}

describe('gitChangeSource', () => {
  it('reduces the status entries to a change-by-path overlay with no counts', async () => {
    const result = await gitChangeSource(remote({})).status(SESSION, SIGNAL)
    expect(result).toEqual({ ok: true, value: { available: true, byPath: { 'src/a.ts': 'modified', 'new.ts': 'untracked' }, counts: {} } })
  })

  it('passes a failed status through untouched', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const result = await gitChangeSource(remote({ status: vi.fn(async () => ({ ok: false, error })) })).status(SESSION, SIGNAL)
    expect(result).toEqual({ ok: false, error })
  })

  it('reads a patch through workspaceGit.diff, passing the session, path, and signal', async () => {
    const diff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const result = await gitChangeSource(remote({ diff })).diff(SESSION, 'src/a.ts', SIGNAL)
    expect(result).toEqual({ ok: true, value: DIFF })
    expect(diff).toHaveBeenCalledWith(SESSION, 'src/a.ts', SIGNAL)
  })

  it('follows the workspace change feed', () => {
    const iterable = (async function* () { /* empty */ })()
    const changes = vi.fn(() => iterable)
    const feed = gitChangeSource(remote({ changes })).subscribe(SESSION, SIGNAL)
    expect(feed).toBe(iterable)
    expect(changes).toHaveBeenCalledWith(SESSION, SIGNAL)
  })
})

describe('sessionChangeSource', () => {
  it('keeps the measured counts of each path beside its category', async () => {
    const result = await sessionChangeSource(remote({})).status(SESSION, SIGNAL)
    expect(result).toEqual({
      ok: true,
      value: {
        available: true,
        byPath: { 'a.txt': 'added', 'b.txt': 'modified', 'c.bin': 'modified' },
        // A path the Host could not measure (a binary side) carries no counts.
        counts: { 'a.txt': { added: 2, removed: 0 }, 'b.txt': { added: 1, removed: 1 } },
      },
    })
  })

  it('keeps a side the host measured on its own when the other is absent', async () => {
    const sessionStatus = vi.fn(async () => ({
      ok: true as const,
      value: {
        available: true,
        root: '/work/app',
        entries: [
          { path: 'only-added.txt', kind: 'added' as const, linesAdded: 4 },
          { path: 'only-removed.txt', kind: 'deleted' as const, linesRemoved: 2 },
        ],
        truncated: false,
      },
    }))
    const result = await sessionChangeSource(remote({ sessionStatus })).status(SESSION, SIGNAL)
    expect(result).toEqual({
      ok: true,
      value: {
        available: true,
        byPath: { 'only-added.txt': 'added', 'only-removed.txt': 'deleted' },
        counts: { 'only-added.txt': { added: 4 }, 'only-removed.txt': { removed: 2 } },
      },
    })
  })

  it('reports a workspace the deployment does not journal as unavailable', async () => {
    const sessionStatus = vi.fn(async () => ({ ok: true, value: { available: false, entries: [], truncated: false } }))
    const result = await sessionChangeSource(remote({ sessionStatus })).status(SESSION, SIGNAL)
    expect(result).toEqual({ ok: true, value: { available: false, byPath: {}, counts: {} } })
  })

  it('passes a failed status through untouched', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const result = await sessionChangeSource(remote({ sessionStatus: vi.fn(async () => ({ ok: false, error })) })).status(SESSION, SIGNAL)
    expect(result).toEqual({ ok: false, error })
  })

  it('reads a patch through workspaceGit.sessionDiff', async () => {
    const sessionDiff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const result = await sessionChangeSource(remote({ sessionDiff })).diff(SESSION, 'a.txt', SIGNAL)
    expect(result).toEqual({ ok: true, value: DIFF })
    expect(sessionDiff).toHaveBeenCalledWith(SESSION, 'a.txt', SIGNAL)
  })
})

describe('combinedChangeSource', () => {
  it('reads Git while it can describe the workspace, and answers its patches from Git too', async () => {
    const status = vi.fn(async () => GIT_STATUS)
    const diff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const sessionStatus = vi.fn(async () => ({ ok: true, value: { available: false, entries: [], truncated: false } }))
    const sessionDiff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const source = combinedChangeSource(remote({ status, diff, sessionStatus, sessionDiff }))

    const overlay = await source.status(SESSION, SIGNAL)
    expect(overlay).toMatchObject({ ok: true, value: { available: true, byPath: { 'src/a.ts': 'modified' } } })
    await source.diff(SESSION, 'src/a.ts', SIGNAL)
    expect(diff).toHaveBeenCalledTimes(1)
    expect(sessionDiff).not.toHaveBeenCalled()
  })

  it('adds what the Session changed beside Git: its extra paths, and its counts for every path', async () => {
    const diff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const sessionDiff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const sessionStatus = vi.fn(async () => ({
      ok: true as const,
      value: {
        available: true,
        root: '/work/app',
        truncated: false,
        entries: [
          { path: 'src/a.ts', kind: 'modified' as const, linesAdded: 3, linesRemoved: 1 },
          { path: 'committed.txt', kind: 'added' as const, linesAdded: 5, linesRemoved: 0 },
        ],
      },
    }))
    const source = combinedChangeSource(remote({ diff, sessionDiff, sessionStatus }))
    const overlay = await source.status(SESSION, SIGNAL)
    expect(overlay).toEqual({
      ok: true,
      value: {
        available: true,
        byPath: { 'src/a.ts': 'modified', 'new.ts': 'untracked', 'committed.txt': 'added' },
        counts: { 'src/a.ts': { added: 3, removed: 1 }, 'committed.txt': { added: 5, removed: 0 } },
      },
    })
    // A path both know is read against Git; one only the journal knows is read from the journal.
    await source.diff(SESSION, 'src/a.ts', SIGNAL)
    expect(diff).toHaveBeenCalledTimes(1)
    await source.diff(SESSION, 'committed.txt', SIGNAL)
    expect(sessionDiff).toHaveBeenCalledTimes(1)
  })

  it('keeps the Git overlay when the journal read fails beside it', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'journal down', {})
    const source = combinedChangeSource(remote({ sessionStatus: vi.fn(async () => ({ ok: false, error })) }))
    await expect(source.status(SESSION, SIGNAL)).resolves.toMatchObject({ ok: true, value: { byPath: { 'src/a.ts': 'modified' } } })
  })

  it('falls back to the Session journal when Git cannot describe the workspace, and keeps reading patches from it', async () => {
    const status = vi.fn(async () => GIT_UNAVAILABLE)
    const diff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const sessionDiff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const source = combinedChangeSource(remote({ status, diff, sessionDiff }))

    const overlay = await source.status(SESSION, SIGNAL)
    expect(overlay).toMatchObject({ ok: true, value: { available: true, byPath: { 'a.txt': 'added' }, counts: { 'a.txt': { added: 2, removed: 0 } } } })
    await source.diff(SESSION, 'a.txt', SIGNAL)
    expect(sessionDiff).toHaveBeenCalledTimes(1)
    expect(diff).not.toHaveBeenCalled()
  })

  it('reads patches through Git before any status read has chosen a source', async () => {
    const diff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const sessionDiff = vi.fn(async () => ({ ok: true, value: DIFF }))
    const source = combinedChangeSource(remote({ diff, sessionDiff }))
    await source.diff(SESSION, 'src/a.ts', SIGNAL)
    expect(diff).toHaveBeenCalledWith(SESSION, 'src/a.ts', SIGNAL)
    expect(sessionDiff).not.toHaveBeenCalled()
  })

  it('keeps the previous choice when the Session read also reports nothing', async () => {
    const status = vi.fn(async () => GIT_UNAVAILABLE)
    const sessionStatus = vi.fn(async () => ({ ok: true, value: { available: false, entries: [], truncated: false } }))
    const source = combinedChangeSource(remote({ status, sessionStatus }))
    await expect(source.status(SESSION, SIGNAL)).resolves.toEqual({ ok: true, value: { available: false, byPath: {}, counts: {} } })
  })

  it('returns a failed Git read instead of swapping sources on a carrier error', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'carrier down', {})
    const sessionStatus = vi.fn(async () => SESSION_STATUS)
    const source = combinedChangeSource(remote({ status: vi.fn(async () => ({ ok: false, error })), sessionStatus }))
    await expect(source.status(SESSION, SIGNAL)).resolves.toEqual({ ok: false, error })
    expect(sessionStatus).not.toHaveBeenCalled()
  })

  it('returns a failed Session read as it is when Git has nothing to say', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'carrier down', {})
    const sessionStatus = vi.fn(async () => ({ ok: false, error }))
    const source = combinedChangeSource(remote({ status: vi.fn(async () => GIT_UNAVAILABLE), sessionStatus }))
    await expect(source.status(SESSION, SIGNAL)).resolves.toEqual({ ok: false, error })
  })

  it('follows one change feed for both sources', () => {
    const iterable = (async function* () { /* empty */ })()
    expect(combinedChangeSource(remote({ changes: vi.fn(() => iterable) })).subscribe(SESSION, SIGNAL)).toBe(iterable)
  })
})

describe('createChangeStream', () => {
  it('opens the workspaceFiles change feed for the session', () => {
    const iterable = (async function* () { /* empty */ })()
    const changes = vi.fn(() => iterable)
    const feed = createChangeStream({ workspaceFiles: { changes } })(SESSION, SIGNAL)
    expect(feed).toBe(iterable)
    expect(changes).toHaveBeenCalledWith(SESSION, SIGNAL)
  })
})
