/**
 * The tree's asynchronous half against a scripted listing, and the Remote
 * adapter under it.
 *
 * The face's contract is what reaches the store and when: a level is `loading`
 * before the listing settles, `ready` or `failed` after, never written once the
 * owner's signal aborted or a newer listing of the level was asked for, and a
 * tab whose record is gone leaves no bucket behind. The adapter's is what it
 * keeps and what it drops: entries and the
 * truncation flag reach the store, the endpoint's workspace-relative path does
 * not, and a failure passes through untouched.
 */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceDirectoryListing, WorkspaceFileWatchFrame } from '@eddym06/traceagent-api-workspace-files/types'
import {
  childPath, createChangeStream, createGitDiff, createGitStatus, createList, filesFace,
  parentPath, workspaceRelative,
} from '../src/client/face.ts'
import type { FilesTreeRemote, GitOverlayData, ReadWorkspaceGit, ReadWorkspaceGitDiff } from '../src/client/face.ts'
import { createFilesStore } from '../src/client/store.ts'
import type { DirLevel } from '../src/client/store.ts'
import { scriptedList } from './scripted-list.client.ts'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'

const SESSION = 's-1' as SessionId
const ROOT = '/work/app'
const TAB = 'tab-1' as TabId

const LEVEL: DirLevel = { entries: [{ name: 'src', type: 'directory' }], truncated: false }

/** A change feed the spec drives by hand: push frames, then end it. */
function scriptedChanges() {
  const queue: WorkspaceFileWatchFrame[] = []
  let wake: (() => void) | undefined
  let done = false
  const iterable: AsyncIterable<WorkspaceFileWatchFrame> = {
    async *[Symbol.asyncIterator]() {
      while (!done || queue.length > 0) {
        const frame = queue.shift()
        if (frame !== undefined) { yield frame; continue }
        if (done) return
        await new Promise<void>((resolve) => { wake = resolve })
      }
    },
  }
  const push = (frame: WorkspaceFileWatchFrame) => { queue.push(frame); wake?.(); wake = undefined }
  const stop = () => { done = true; wake?.(); wake = undefined }
  return {
    follow: () => iterable,
    change: (absolutePath: string) => { push({ kind: 'change', change: { absolutePath, version: 'v' } }) },
    ready: () => { push({ kind: 'ready' }) },
    stop,
  }
}

const OK_STATUS: GitOverlayData = { available: true, byPath: {} }
const OK_DIFF = {
  available: true,
  path: 'src/a.ts',
  kind: 'text',
  patch: '@@ -1 +1 @@\n-old\n+new\n',
  added: 1,
  removed: 1,
  truncated: false,
} as const

function mount(overrides?: {
  gitStatus?: ReadWorkspaceGit
  gitDiff?: ReadWorkspaceGitDiff
  changes?: ReturnType<typeof scriptedChanges>
}) {
  const instance = createFilesStore().create()
  const script = scriptedList()
  const feed = overrides?.changes ?? scriptedChanges()
  const gitStatus = overrides?.gitStatus ?? vi.fn<ReadWorkspaceGit>().mockResolvedValue({ ok: true, value: OK_STATUS })
  const gitDiff = overrides?.gitDiff ?? vi.fn<ReadWorkspaceGitDiff>().mockResolvedValue({ ok: true, value: OK_DIFF })
  const face = filesFace(script.list, gitStatus, gitDiff, feed.follow)(SESSION, instance.actions)
  return { ...script, feed, gitStatus, gitDiff, face, instance, snapshot: () => instance.getSnapshot().byTab[TAB] }
}

/** Let queued microtasks (the face's `.then` writes and the feed loop) run. */
async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('filesFace', () => {
  it('start seeds the tab and lists the root with the session and the absolute root path', async () => {
    const { face, list, settle, snapshot } = mount()
    const controller = new AbortController()
    face.start(TAB, ROOT, controller.signal)
    expect(list).toHaveBeenCalledWith(SESSION, ROOT, controller.signal)
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'loading' })
    await settle({ ok: true, value: LEVEL })
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'ready', level: LEVEL })
  })

  it('records a failed listing under its level', async () => {
    const { face, settle, snapshot } = mount()
    face.start(TAB, ROOT, new AbortController().signal)
    const error = new RemoteError('workspace-file/not-directory', 'not a directory', { path: ROOT, kind: 'file' })
    await settle({ ok: false, error })
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'failed', failure: error })
  })

  it('toggle expands and lists a directory the first time, and only toggles afterwards', async () => {
    const { face, list, settle, snapshot } = mount()
    const signal = new AbortController().signal
    const child = `${ROOT}/src`
    face.start(TAB, ROOT, signal)
    await settle({ ok: true, value: LEVEL })
    face.toggle(TAB, child, false, signal)
    expect(list).toHaveBeenLastCalledWith(SESSION, child, signal)
    expect(snapshot()!.expanded).toEqual([ROOT, child])
    await settle({ ok: true, value: LEVEL })
    face.toggle(TAB, child, true, signal)
    expect(snapshot()!.expanded).toEqual([ROOT])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('abort forgets the bucket and a late settlement writes nothing', async () => {
    const { face, settle, snapshot } = mount()
    const controller = new AbortController()
    face.start(TAB, ROOT, controller.signal)
    controller.abort()
    expect(snapshot()).toBeUndefined()
    await settle({ ok: true, value: LEVEL })
    expect(snapshot()).toBeUndefined()
  })

  it('makes no request for a record that already ended', () => {
    const { face, list } = mount()
    const controller = new AbortController()
    controller.abort()
    face.load(TAB, ROOT, controller.signal)
    expect(list).not.toHaveBeenCalled()
  })

  it('lets the latest listing of a level win, whichever settles first', async () => {
    const { face, list, settle, settleLatest, snapshot, outstanding } = mount()
    const signal = new AbortController().signal
    const older: DirLevel = { entries: [{ name: 'old.txt', type: 'file' }], truncated: false }
    face.start(TAB, ROOT, signal)
    // The reload gesture asks for the root again while the first listing is still out.
    face.load(TAB, ROOT, signal)
    expect(list).toHaveBeenCalledTimes(2)
    expect(outstanding()).toEqual([ROOT, ROOT])
    await settleLatest({ ok: true, value: LEVEL })
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'ready', level: LEVEL })
    // The retired listing lands afterwards and changes nothing.
    await settle({ ok: true, value: older })
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'ready', level: LEVEL })
    // A retired failure is dropped the same way.
    face.load(TAB, ROOT, signal)
    face.load(TAB, ROOT, signal)
    await settleLatest({ ok: true, value: LEVEL })
    await settle({ ok: false, error: new RemoteError('workspace-file/not-found', 'gone', { path: ROOT }) })
    expect(snapshot()!.levels[ROOT]).toEqual({ kind: 'ready', level: LEVEL })
  })
})

describe('createList', () => {
  it('passes the session, the absolute path, and the signal through, and keeps entries and truncation', async () => {
    const listing: WorkspaceDirectoryListing = {
      path: 'src',
      entries: [{ name: 'a.ts', type: 'file', size: 3 }],
      truncated: true,
    }
    const list = vi.fn<FilesTreeRemote['workspaceFiles']['list']>()
      .mockResolvedValue({ ok: true, value: listing })
    const signal = new AbortController().signal
    const result = await createList({ workspaceFiles: { list } })(SESSION, `${ROOT}/src`, signal)
    expect(list).toHaveBeenCalledWith(SESSION, `${ROOT}/src`, signal)
    expect(result).toEqual({ ok: true, value: { entries: listing.entries, truncated: true } })
  })

  it('returns a failure as the endpoint reported it', async () => {
    const error = new RemoteError('workspace-file/not-directory', 'file', { path: 'x', kind: 'file' })
    const list = vi.fn<FilesTreeRemote['workspaceFiles']['list']>()
      .mockResolvedValue({ ok: false, error })
    const result = await createList({ workspaceFiles: { list } })(SESSION, `${ROOT}/x`, new AbortController().signal)
    expect(result).toEqual({ ok: false, error })
  })
})

describe('filesFace Git overlay and change feed', () => {
  /** Let the feed's async-generator loop pick up a pushed frame. */
  const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

  it('records the Git overlay on start', async () => {
    const gitStatus = vi.fn<ReadWorkspaceGit>()
      .mockResolvedValue({ ok: true, value: { available: true, byPath: { 'src/a.ts': 'modified' } } })
    const { face, snapshot } = mount({ gitStatus })
    face.start(TAB, ROOT, new AbortController().signal)
    await flush()
    expect(gitStatus).toHaveBeenCalledWith(SESSION, expect.any(AbortSignal))
    expect(snapshot()!.git).toEqual({ loaded: true, available: true, byPath: { 'src/a.ts': 'modified' } })
  })

  it('leaves the overlay untouched when the status read fails', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', { })
    const gitStatus = vi.fn<ReadWorkspaceGit>().mockResolvedValue({ ok: false, error })
    const { face, snapshot } = mount({ gitStatus })
    face.start(TAB, ROOT, new AbortController().signal)
    await flush()
    expect(snapshot()!.git).toEqual({ loaded: false, available: false, byPath: {} })
  })

  it('re-lists only a loaded directory when the feed reports a change under it, and pulses the path', async () => {
    const feed = scriptedChanges()
    const { face, list, settle, snapshot } = mount({ changes: feed })
    const signal = new AbortController().signal
    const src = `${ROOT}/src`
    face.start(TAB, ROOT, signal)
    await settle({ ok: true, value: LEVEL })
    face.toggle(TAB, src, false, signal)
    await settle({ ok: true, value: LEVEL })
    const before = list.mock.calls.length
    feed.change(`${src}/a.ts`)
    await tick()
    await settle({ ok: true, value: LEVEL })
    expect(list.mock.calls.length).toBe(before + 1)
    expect(list).toHaveBeenLastCalledWith(SESSION, src, signal)
    expect(snapshot()!.pulses[`${src}/a.ts`]).toBeGreaterThan(0)
  })

  it('pulses but does not re-list when the changed path is under an unloaded directory', async () => {
    const feed = scriptedChanges()
    const { face, list, settle, snapshot } = mount({ changes: feed })
    const signal = new AbortController().signal
    face.start(TAB, ROOT, signal)
    await settle({ ok: true, value: LEVEL })
    const before = list.mock.calls.length
    feed.change(`${ROOT}/other/x.ts`)
    await tick()
    expect(list.mock.calls.length).toBe(before)
    expect(snapshot()!.pulses[`${ROOT}/other/x.ts`]).toBeGreaterThan(0)
  })

  it('ignores a ready frame', async () => {
    const feed = scriptedChanges()
    const { face, list, settle, snapshot } = mount({ changes: feed })
    const signal = new AbortController().signal
    face.start(TAB, ROOT, signal)
    await settle({ ok: true, value: LEVEL })
    const before = list.mock.calls.length
    feed.ready()
    await tick()
    expect(list.mock.calls.length).toBe(before)
    expect(snapshot()!.pulses).toEqual({})
  })

  it('makes no status read for a record that already ended', () => {
    const gitStatus = vi.fn<ReadWorkspaceGit>().mockResolvedValue({ ok: true, value: OK_STATUS })
    const { face } = mount({ gitStatus })
    const controller = new AbortController()
    controller.abort()
    face.refreshGit(TAB, controller.signal)
    expect(gitStatus).not.toHaveBeenCalled()
  })

  it('clears a pending debounced refresh when the record ends', async () => {
    const feed = scriptedChanges()
    const { face, snapshot } = mount({ changes: feed })
    const controller = new AbortController()
    face.start(TAB, ROOT, controller.signal)
    feed.change(`${ROOT}/a.ts`)
    await tick() // the feed loop schedules the debounced refresh
    controller.abort() // the abort listener finds the timer pending and clears it
    expect(snapshot()).toBeUndefined()
  })

  it('drops a frame that arrives after the record ended', async () => {
    const feed = scriptedChanges()
    const { face, snapshot } = mount({ changes: feed })
    const controller = new AbortController()
    face.start(TAB, ROOT, controller.signal)
    controller.abort()
    feed.change(`${ROOT}/a.ts`)
    await tick()
    expect(snapshot()).toBeUndefined()
  })

  it('debounces a Git refresh after a burst of changes', async () => {
    vi.useFakeTimers()
    try {
      const feed = scriptedChanges()
      const gitStatus = vi.fn<ReadWorkspaceGit>().mockResolvedValue({ ok: true, value: OK_STATUS })
      const { face } = mount({ changes: feed, gitStatus })
      const signal = new AbortController().signal
      face.start(TAB, ROOT, signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(gitStatus).toHaveBeenCalledTimes(1) // the start read
      feed.change(`${ROOT}/a.ts`)
      feed.change(`${ROOT}/b.ts`)
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(500)
      expect(gitStatus).toHaveBeenCalledTimes(2) // one coalesced refresh for the burst
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('filesFace diff', () => {
  /** A read the spec settles by hand. */
  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((settle) => { resolve = settle })
    return { promise, resolve }
  }

  it('opens a path in loading and records the settled diff', async () => {
    const { face, instance, gitDiff, snapshot } = mount()
    instance.actions.start(TAB, ROOT)
    const signal = new AbortController().signal
    face.loadDiff(TAB, 'src/a.ts', signal)
    expect(gitDiff).toHaveBeenCalledWith(SESSION, 'src/a.ts', signal)
    expect(snapshot()!.diff).toEqual({ path: 'src/a.ts', busy: true, result: null })
    await flush()
    expect(snapshot()!.diff).toEqual({ path: 'src/a.ts', busy: false, result: OK_DIFF })
  })

  it('records a failed read as a settled empty diff', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const gitDiff = vi.fn<ReadWorkspaceGitDiff>().mockResolvedValue({ ok: false, error })
    const { face, instance, snapshot } = mount({ gitDiff })
    instance.actions.start(TAB, ROOT)
    face.loadDiff(TAB, 'src/a.ts', new AbortController().signal)
    await flush()
    expect(snapshot()!.diff).toEqual({ path: 'src/a.ts', busy: false, result: null })
  })

  it('makes no diff request for a record that already ended', () => {
    const { face, gitDiff } = mount()
    const controller = new AbortController()
    controller.abort()
    face.loadDiff(TAB, 'src/a.ts', controller.signal)
    expect(gitDiff).not.toHaveBeenCalled()
  })

  it('lets the latest read of a path win and drops the retired settlement', async () => {
    const first = deferred<Awaited<ReturnType<ReadWorkspaceGitDiff>>>()
    const second = deferred<Awaited<ReturnType<ReadWorkspaceGitDiff>>>()
    const gitDiff = vi.fn<ReadWorkspaceGitDiff>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const { face, instance, snapshot } = mount({ gitDiff })
    instance.actions.start(TAB, ROOT)
    const signal = new AbortController().signal
    face.loadDiff(TAB, 'src/a.ts', signal)
    face.loadDiff(TAB, 'src/a.ts', signal)
    second.resolve({ ok: true, value: { ...OK_DIFF, patch: '+newer\n' } })
    await flush()
    expect(snapshot()!.diff?.result).toMatchObject({ patch: '+newer\n' })
    first.resolve({ ok: true, value: OK_DIFF })
    await flush()
    expect(snapshot()!.diff?.result).toMatchObject({ patch: '+newer\n' })
  })

  it('drops a settlement after the record ended', async () => {
    const pending = deferred<Awaited<ReturnType<ReadWorkspaceGitDiff>>>()
    const gitDiff = vi.fn<ReadWorkspaceGitDiff>().mockReturnValue(pending.promise)
    const { face, snapshot } = mount({ gitDiff })
    const controller = new AbortController()
    face.start(TAB, ROOT, controller.signal)
    face.loadDiff(TAB, 'src/a.ts', controller.signal)
    controller.abort()
    expect(snapshot()).toBeUndefined()
    pending.resolve({ ok: true, value: OK_DIFF })
    await flush()
    expect(snapshot()).toBeUndefined()
  })
})

describe('createGitDiff', () => {
  it('passes the session, path, and signal through', async () => {
    const diff = vi.fn<FilesTreeRemote['workspaceGit']['diff']>().mockResolvedValue({ ok: true, value: OK_DIFF })
    const signal = new AbortController().signal
    const result = await createGitDiff({ workspaceGit: { diff } })(SESSION, 'src/a.ts', signal)
    expect(result).toEqual({ ok: true, value: OK_DIFF })
    expect(diff).toHaveBeenCalledWith(SESSION, 'src/a.ts', signal)
  })

  it('passes a failure through untouched', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const diff = vi.fn<FilesTreeRemote['workspaceGit']['diff']>().mockResolvedValue({ ok: false, error })
    const result = await createGitDiff({ workspaceGit: { diff } })(SESSION, 'src/a.ts', new AbortController().signal)
    expect(result).toEqual({ ok: false, error })
  })
})

describe('createGitStatus', () => {
  it('reduces the status entries to a change-by-path overlay', async () => {
    const status = vi.fn<FilesTreeRemote['workspaceGit']['status']>().mockResolvedValue({
      ok: true,
      value: {
        available: true,
        entries: [
          { path: 'src/a.ts', kind: 'modified', staged: false, index: ' ', worktree: 'M' },
          { path: 'new.ts', kind: 'untracked', staged: false, index: '?', worktree: '?' },
        ],
        truncated: false,
      },
    })
    const result = await createGitStatus({ workspaceGit: { status } })(SESSION, new AbortController().signal)
    expect(result).toEqual({ ok: true, value: { available: true, byPath: { 'src/a.ts': 'modified', 'new.ts': 'untracked' } } })
  })

  it('passes a failure through untouched', async () => {
    const error = new RemoteError('workspace-git/unavailable', 'no repo', {})
    const status = vi.fn<FilesTreeRemote['workspaceGit']['status']>().mockResolvedValue({ ok: false, error })
    const result = await createGitStatus({ workspaceGit: { status } })(SESSION, new AbortController().signal)
    expect(result).toEqual({ ok: false, error })
  })
})

describe('createChangeStream', () => {
  it('opens the workspaceFiles change feed for the session', () => {
    const iterable = (async function* () { /* empty */ })()
    const changes = vi.fn<FilesTreeRemote['workspaceFiles']['changes']>().mockReturnValue(iterable)
    const signal = new AbortController().signal
    expect(createChangeStream({ workspaceFiles: { changes } })(SESSION, signal)).toBe(iterable)
    expect(changes).toHaveBeenCalledWith(SESSION, signal)
  })
})

describe('parentPath', () => {
  it('drops the last segment, and stops at a root', () => {
    expect(parentPath('/work/app/src/a.ts')).toBe('/work/app/src')
    expect(parentPath('C:\\work\\a.ts')).toBe('C:\\work')
    expect(parentPath('/a')).toBeUndefined()
    expect(parentPath('a')).toBeUndefined()
  })
})

describe('workspaceRelative', () => {
  it('makes a slash-joined path relative to the root', () => {
    expect(workspaceRelative('/work/app', '/work/app/src/a.ts')).toBe('src/a.ts')
    expect(workspaceRelative('/work/app/', '/work/app/src')).toBe('src')
    expect(workspaceRelative('C:\\work', 'C:\\work\\src\\a.ts')).toBe('src/a.ts')
    expect(workspaceRelative('/work/app', '/work/app')).toBe('')
    expect(workspaceRelative('/work/app', '/elsewhere/x')).toBe('elsewhere/x')
  })
})

describe('childPath', () => {
  it('joins with one slash whatever the parent ends in', () => {
    expect(childPath('/work/app', 'src')).toBe('/work/app/src')
    expect(childPath('/work/app/', 'src')).toBe('/work/app/src')
    expect(childPath('/', 'etc')).toBe('/etc')
    expect(childPath('C:\\work\\', 'src')).toBe('C:\\work/src')
  })
})
