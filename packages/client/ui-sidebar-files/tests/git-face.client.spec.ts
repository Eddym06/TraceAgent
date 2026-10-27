// @vitest-environment jsdom
/**
 * The Git view's face against a scripted Remote: the abort races (an aborted
 * signal short-circuits, and an in-flight mutation that aborts writes nothing),
 * and the change-feed coalescing (rapid frames collapse to one refresh, a
 * pending refresh is cleared on abort, and frames after abort stop the loop).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gitFace } from '../src/client/git-face.ts'
import type { GitPanelRemote } from '../src/client/git-face.ts'
import { createGitStore } from '../src/client/git-store.ts'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'

const SESSION = 's-test' as SessionId
const TAB = 'tab-git' as TabId
const ROOT = '/work/app'

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

/** A change feed the test drives, never-ending until `end`. */
function makeFeed() {
  const queue: Array<{ kind: 'change'; change: { absolutePath: string } }> = []
  let notify: (() => void) | undefined
  const done = false
  return {
    iterable: {
      async *[Symbol.asyncIterator]() {
        yield { kind: 'ready' as const }
        while (!done) {
          if (queue.length === 0) await new Promise<void>((resolve) => { notify = resolve })
          while (queue.length > 0) yield queue.shift()!
        }
      },
    },
    push: (path: string) => { queue.push({ kind: 'change', change: { absolutePath: path } }); notify?.(); notify = undefined },
  }
}

function setup() {
  const store = createGitStore().create()
  const feed = makeFeed()
  const remote = {
    workspaceGit: {
      status: vi.fn().mockResolvedValue({ ok: true, value: { available: true, root: ROOT, entries: [], truncated: false } }),
      branch: vi.fn().mockResolvedValue({ ok: true, value: { available: true, name: 'main', ahead: 0, behind: 0 } }),
      apply: vi.fn(),
      commit: vi.fn(),
      sync: vi.fn(),
      diff: vi.fn(),
      history: vi.fn().mockResolvedValue({ ok: true, value: { available: true, entries: [] } }),
      commitDetails: vi.fn(),
      sessionStatus: vi.fn().mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } }),
      sessionDiff: vi.fn(),
    },
    workspaceFiles: { changes: vi.fn(() => feed.iterable) },
  }
  const face = gitFace(remote as unknown as GitPanelRemote)(SESSION, store.actions)
  return { store, feed, remote, face }
}

afterEach(() => { vi.useRealTimers() })

describe('git face session fallback', () => {
  const journal = {
    available: true,
    root: ROOT,
    truncated: false,
    entries: [
      { path: 'src/a.ts', kind: 'modified', linesAdded: 4, linesRemoved: 1 },
      { path: 'new.txt', kind: 'untracked', linesAdded: 2 },
      { path: 'gone.txt', kind: 'deleted' },
    ],
  }

  it('shows the journal, with counts and no branch, when the folder is not a repository', async () => {
    const { store, remote, face } = setup()
    remote.workspaceGit.status.mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } })
    remote.workspaceGit.sessionStatus.mockResolvedValue({ ok: true, value: journal })
    face.start(TAB, new AbortController().signal)
    await tick()
    const view = store.getSnapshot().byTab[TAB]!
    expect(view).toMatchObject({ available: true, mode: 'session', branch: null, root: ROOT })
    expect(view.entries.map(entry => [entry.path, entry.kind, entry.index, entry.worktree])).toEqual([
      ['src/a.ts', 'modified', ' ', 'M'],
      ['new.txt', 'untracked', ' ', 'A'],
      ['gone.txt', 'deleted', ' ', 'D'],
    ])
    expect(view.counts).toEqual({ 'src/a.ts': { added: 4, removed: 1 }, 'new.txt': { added: 2 } })
  })

  it('reads a selected path from the journal in session mode, and from Git otherwise', async () => {
    const { remote, face } = setup()
    remote.workspaceGit.status.mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } })
    remote.workspaceGit.sessionStatus.mockResolvedValue({ ok: true, value: journal })
    remote.workspaceGit.sessionDiff.mockResolvedValue({ ok: true, value: { available: true, path: 'src/a.ts', kind: 'text', patch: 'x', added: 1, removed: 0, truncated: false } })
    const controller = new AbortController()
    face.start(TAB, controller.signal)
    await tick()
    face.loadDiff(TAB, 'src/a.ts', controller.signal)
    expect(remote.workspaceGit.sessionDiff).toHaveBeenCalledWith(SESSION, 'src/a.ts', controller.signal)
    expect(remote.workspaceGit.diff).not.toHaveBeenCalled()
  })

  it('prefers Git when it can describe the workspace, still carrying the journal counts', async () => {
    const { store, remote, face } = setup()
    remote.workspaceGit.status.mockResolvedValue({
      ok: true,
      value: { available: true, root: ROOT, truncated: false, entries: [{ path: 'src/a.ts', kind: 'modified', staged: false, index: ' ', worktree: 'M' }] },
    })
    remote.workspaceGit.sessionStatus.mockResolvedValue({ ok: true, value: journal })
    face.start(TAB, new AbortController().signal)
    await tick()
    const view = store.getSnapshot().byTab[TAB]!
    expect(view.mode).toBe('git')
    expect(view.branch).not.toBeNull()
    expect(view.counts['src/a.ts']).toEqual({ added: 4, removed: 1 })
  })

  it('keeps Git unavailable when the journal cannot be read either', async () => {
    const { store, remote, face } = setup()
    remote.workspaceGit.status.mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } })
    remote.workspaceGit.sessionStatus.mockResolvedValue({ ok: false, error: { code: 'x', message: 'boom' } })
    face.start(TAB, new AbortController().signal)
    await tick()
    expect(store.getSnapshot().byTab[TAB]).toMatchObject({ available: false, mode: 'git', counts: {} })
  })
})

describe('git face', () => {
  it('short-circuits every operation when the signal is already aborted', () => {
    const { remote, face } = setup()
    const controller = new AbortController()
    controller.abort()
    face.refresh(TAB, controller.signal)
    face.apply(TAB, 'stage', ['a.ts'], controller.signal)
    face.commit(TAB, 'm', controller.signal)
    face.sync(TAB, 'push', controller.signal)
    face.loadDiff(TAB, 'a.ts', controller.signal)
    expect(remote.workspaceGit.status).not.toHaveBeenCalled()
    expect(remote.workspaceGit.apply).not.toHaveBeenCalled()
    expect(remote.workspaceGit.commit).not.toHaveBeenCalled()
    expect(remote.workspaceGit.sync).not.toHaveBeenCalled()
    expect(remote.workspaceGit.diff).not.toHaveBeenCalled()
  })

  it('drops a diff read that is aborted mid-flight', async () => {
    const { store, remote, face } = setup()
    const pending = deferred<{ ok: true; value: unknown }>()
    remote.workspaceGit.diff.mockReturnValue(pending.promise)
    const controller = new AbortController()
    face.start(TAB, controller.signal)
    await tick()
    face.loadDiff(TAB, 'a.ts', controller.signal)
    controller.abort()
    pending.resolve({ ok: true, value: { available: true, path: 'a.ts', kind: 'text', patch: 'x', added: 0, removed: 0, truncated: false } })
    await tick()
    expect(store.getSnapshot().byTab[TAB]).toBeUndefined()
  })

  it('writes nothing when a commit aborts mid-flight', async () => {
    const { store, remote, face } = setup()
    const pending = deferred<{ ok: true; value: { hash: string; summary: string } }>()
    remote.workspaceGit.commit.mockReturnValue(pending.promise)
    const controller = new AbortController()
    face.start(TAB, controller.signal)
    await tick()
    store.actions.setMessage(TAB, 'msg')
    face.commit(TAB, 'msg', controller.signal)
    controller.abort()
    pending.resolve({ ok: true, value: { hash: 'h', summary: 's' } })
    await tick()
    // The abort forgot the bucket; the settled commit touched nothing and did not throw.
    expect(store.getSnapshot().byTab[TAB]).toBeUndefined()
  })

  it('writes nothing when a sync aborts mid-flight', async () => {
    const { store, remote, face } = setup()
    const pending = deferred<{ ok: true; value: { summary: string } }>()
    remote.workspaceGit.sync.mockReturnValue(pending.promise)
    const controller = new AbortController()
    face.start(TAB, controller.signal)
    await tick()
    face.sync(TAB, 'push', controller.signal)
    controller.abort()
    pending.resolve({ ok: true, value: { summary: 'done' } })
    await tick()
    expect(store.getSnapshot().byTab[TAB]).toBeUndefined()
  })

  it('coalesces rapid change frames, clears a pending refresh on abort, and stops the loop', async () => {
    const { remote, feed, face } = setup()
    const controller = new AbortController()
    face.start(TAB, controller.signal)
    await tick()
    const initial = remote.workspaceGit.status.mock.calls.length
    feed.push(`${ROOT}/a.ts`)
    await tick()
    feed.push(`${ROOT}/b.ts`) // a debounce timer is already pending, so it is cleared and reset
    await tick()
    controller.abort() // the pending debounce timer is cleared before it can fire
    feed.push(`${ROOT}/c.ts`) // the loop wakes, sees the abort, and returns
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    // No debounced refresh ever fired after the initial read.
    expect(remote.workspaceGit.status.mock.calls.length).toBe(initial)
  })
})
