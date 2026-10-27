/**
 * Mount the Git Tree panel over a real store instance and a scripted Remote.
 *
 * The panel reads a handful of props; the rest of the standard kit is
 * framework-injected and never touched here, so one documented cast keeps the
 * harness to what is actually exercised.
 */
import { useSyncExternalStore } from 'react'
import { render } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { SidebarRightTabActions } from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { gitFace } from '../src/client/git-face.ts'
import type { GitPanelRemote } from '../src/client/git-face.ts'
import { GitPanel } from '../src/client/GitPanel.tsx'
import type { GitPanelProps } from '../src/client/GitPanel.tsx'
import { en } from '../src/client/locales.ts'
import { createGitStore } from '../src/client/git-store.ts'
import { primeMaterialIconMap } from '../src/client/material-file-icon.tsx'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'
import type { WorkspaceGitBranch, WorkspaceGitEntry, WorkspaceGitStatus } from '@eddym06/traceagent-api-workspace-git/types'

export const SESSION = 's-test' as SessionId
export const ROOT = '/work/app'
export const TAB = 'tab-git' as TabId

primeMaterialIconMap({
  file: 'file', folder: 'folder', folderExpanded: 'folder-open',
  fileExtensions: {}, fileNames: {}, folderNames: {}, folderNamesExpanded: {},
  light: { fileExtensions: {}, fileNames: {}, folderNames: {}, folderNamesExpanded: {} },
})

/** A ready status with the given entries. */
export function statusOf(entries: readonly WorkspaceGitEntry[], truncated = false): WorkspaceGitStatus {
  return { available: true, root: ROOT, entries, truncated }
}

/** A branch standing. */
export function branchOf(over: Partial<WorkspaceGitBranch> = {}): WorkspaceGitBranch {
  return { available: true, name: 'main', ahead: 0, behind: 0, ...over }
}

/** An entry with the given path and porcelain columns. */
export function entryOf(path: string, index: string, worktree: string, kind: WorkspaceGitEntry['kind']): WorkspaceGitEntry {
  return { path, kind, staged: index !== ' ' && index !== '?', index, worktree }
}

type GitStoreInstance = ReturnType<ReturnType<typeof createGitStore>['create']>

function hookOf<T>(inst: { subscribe: (fn: () => void) => () => void; getSnapshot: () => T }) {
  return function useSelector<S>(sel: (s: T) => S): S {
    return sel(useSyncExternalStore(inst.subscribe, inst.getSnapshot))
  }
}

/** A scripted Remote whose methods are recording mocks. */
export interface ScriptRemote {
  status: Mock
  branch: Mock
  apply: Mock
  commit: Mock
  sync: Mock
  diff: Mock
  history: Mock
  commitDetails: Mock
  sessionStatus: Mock
  sessionDiff: Mock
  changes: Mock
  feed: { push: (path: string) => void; end: () => void }
}

/** A never-ending async iterable of change frames the test drives. */
function makeFeed() {
  const queue: Array<{ kind: 'change'; change: { absolutePath: string } }> = []
  let notify: (() => void) | undefined
  let done = false
  const iterable = {
    async *[Symbol.asyncIterator]() {
      yield { kind: 'ready' as const }
      while (!done) {
        if (queue.length === 0) await new Promise<void>((resolve) => { notify = resolve })
        while (queue.length > 0) yield queue.shift()!
      }
    },
  }
  return {
    iterable,
    push: (path: string) => { queue.push({ kind: 'change', change: { absolutePath: path } }); notify?.(); notify = undefined },
    end: () => { done = true; notify?.(); notify = undefined },
  }
}

export interface Mounted {
  readonly view: RenderResult
  readonly instance: GitStoreInstance
  readonly remote: ScriptRemote
  readonly controller: AbortController
  readonly tabActions: { openResource: Mock; openTab: Mock; close: Mock }
}

function harness(cwd: string | null, setup?: (remote: ScriptRemote) => void) {
  const instance = createGitStore().create()
  const feed = makeFeed()
  const remote: ScriptRemote = {
    status: vi.fn().mockResolvedValue({ ok: true, value: statusOf([]) }),
    branch: vi.fn().mockResolvedValue({ ok: true, value: branchOf() }),
    apply: vi.fn().mockResolvedValue({ ok: true, value: statusOf([]) }),
    commit: vi.fn().mockResolvedValue({ ok: true, value: { hash: 'abc1234', summary: '[main abc1234] msg' } }),
    sync: vi.fn().mockResolvedValue({ ok: true, value: { summary: 'Everything up-to-date' } }),
    diff: vi.fn().mockResolvedValue({ ok: true, value: { available: true, path: 'x', kind: 'text', patch: '@@ -1 +1 @@\n-old\n+new\n', added: 1, removed: 1, truncated: false } }),
    // The journal is off by default, so a workspace that is not a repository reads as unavailable.
    sessionStatus: vi.fn().mockResolvedValue({ ok: true, value: { available: false, entries: [], truncated: false } }),
    sessionDiff: vi.fn().mockResolvedValue({ ok: true, value: { available: true, path: 'x', kind: 'text', patch: '@@ -1 +1 @@' + String.fromCharCode(10) + '-old' + String.fromCharCode(10) + '+new' + String.fromCharCode(10), added: 1, removed: 1, truncated: false } }),
    changes: vi.fn(() => feed.iterable),
    history: vi.fn().mockResolvedValue({ ok: true, value: { available: true, entries: [] } }),
    commitDetails: vi.fn().mockResolvedValue({ ok: true, value: { hash: 'a'.repeat(40), message: 'Commit details', files: [], truncated: false } }),
    feed: { push: feed.push, end: feed.end },
  }
  // Configure before the panel mounts, so its first refresh sees these results.
  setup?.(remote)
  const remoteFace: GitPanelRemote = {
    workspaceGit: {
      status: remote.status as never, branch: remote.branch as never, apply: remote.apply as never,
      commit: remote.commit as never, sync: remote.sync as never, diff: remote.diff as never,
      history: remote.history as never, commitDetails: remote.commitDetails as never,
      backups: vi.fn() as never, restoreBackup: vi.fn() as never,
      sessionStatus: remote.sessionStatus as never, sessionDiff: remote.sessionDiff as never,
    },
    workspaceFiles: { changes: remote.changes as never },
  }
  const face = gitFace(remoteFace)(SESSION, instance.actions)
  const controller = new AbortController()
  const tabActions = { openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() }
  const sessions = { byId: cwd === null ? {} : { [SESSION]: { cwd } } } as unknown as SessionListState
  const shared = {
    useTabInfo: () => ({
      sidebar: { expanded: true, fullscreen: false },
      panel: { id: 'pane-1' },
      tab: {
        id: TAB, kind: 'git-tree', contentId: 'git-tree', title: en['git.title'], visible: true,
        navigation: { address: 'git', params: undefined, revision: 1 },
        signal: controller.signal,
        actions: tabActions as unknown as SidebarRightTabActions,
      },
    }),
    sessionId: SESSION,
    useSessions: <S,>(sel: (s: SessionListState) => S) => sel(sessions),
    useStore: hookOf(instance),
    actions: instance.actions,
    ...face,
    t: makeTranslate(en),
  }
  return { instance, remote, controller, tabActions, shared }
}

/**
 * Mount the Git panel.
 * @param cwd - the session's working directory; `null` for a session without one.
 * @param setup - configure the scripted Remote before the panel's first refresh.
 */
export function mountGit(cwd: string | null = ROOT, setup?: (remote: ScriptRemote) => void): Mounted {
  const { shared, ...hands } = harness(cwd, setup)
  const view = render(<GitPanel {...shared as unknown as GitPanelProps} />)
  return { ...hands, view }
}
