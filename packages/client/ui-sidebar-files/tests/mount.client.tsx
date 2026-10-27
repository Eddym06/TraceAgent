/**
 * Mount the body over a real store instance and a scripted listing.
 *
 * The component reads a handful of its props; the rest of the standard kit is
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
import { filesFace } from '../src/client/face.ts'
import type { FilesInjected, GitOverlayData, ReadWorkspaceGit, ReadWorkspaceGitDiff } from '../src/client/face.ts'
import { FilesBody } from '../src/client/FilesBody.tsx'
import type { FilesBodyProps } from '../src/client/FilesBody.tsx'
import { primeMaterialIconMap } from '../src/client/material-file-icon.tsx'

// Seed a small icon lookup so rows resolve deterministic Material icons without
// reaching the network; distinct file types then render distinct `<img>` icons.
primeMaterialIconMap({
  file: 'file', folder: 'folder', folderExpanded: 'folder-open',
  fileExtensions: { env: 'tune', ts: 'typescript', md: 'markdown' },
  fileNames: { 'readme.md': 'readme' },
  folderNames: { src: 'folder-src' },
  folderNamesExpanded: { src: 'folder-src-open' },
  light: { fileExtensions: {}, fileNames: {}, folderNames: {}, folderNamesExpanded: {} },
})
import { en } from '../src/client/locales.ts'
import { createFilesStore } from '../src/client/store.ts'
import { scriptedList } from './scripted-list.client.ts'
import type { ScriptedList } from './scripted-list.client.ts'
import type { TabId } from '@eddym06/traceagent-client-ui-dockkit'

export const SESSION = 's-test' as SessionId
export const ROOT = '/work/app'
export const TAB = 'tab-1' as TabId

/** The default changed-file patch the scripted diff returns. */
export const DIFF = {
  available: true,
  path: 'README.md',
  kind: 'text',
  patch: '@@ -1 +1 @@\n-old\n+new\n',
  added: 1,
  removed: 1,
  truncated: false,
} as const

/** Test-local selector hook over a framework-neutral store instance. */
function hookOf<T>(inst: { subscribe: (fn: () => void) => () => void; getSnapshot: () => T }) {
  return function useSelector<S>(sel: (s: T) => S): S {
    return sel(useSyncExternalStore(inst.subscribe, inst.getSnapshot))
  }
}

/** A live instance of the tree's store, as the framework would mint one per session. */
type FilesStoreInstance = ReturnType<ReturnType<typeof createFilesStore>['create']>

/** The owner's tab actions as recording mocks. */
interface MockedTabActions {
  readonly openResource: Mock<SidebarRightTabActions['openResource']>
  readonly openTab: Mock<SidebarRightTabActions['openTab']>
  readonly close: Mock<SidebarRightTabActions['close']>
}

/** What a spec holds after mounting: the rendered view and every hand on the tree. */
export interface Mounted {
  readonly view: RenderResult
  readonly instance: FilesStoreInstance
  readonly script: ScriptedList
  readonly gitStatus: Mock<ReadWorkspaceGit>
  readonly gitDiff: Mock<ReadWorkspaceGitDiff>
  readonly face: FilesInjected
  readonly controller: AbortController
  readonly tabActions: MockedTabActions
}

/** One store instance, one face, one owner share. */
function harness(cwd: string | null, status: GitOverlayData, params?: unknown) {
  const instance = createFilesStore().create()
  const script = scriptedList()
  // The body's own contract is the tree; Git and the change feed are inert here
  // (no repository, an empty feed), so the DOM under test is unchanged by them.
  const gitStatus: Mock<ReadWorkspaceGit> = vi.fn<ReadWorkspaceGit>()
    .mockResolvedValue({ ok: true, value: status })
  const gitDiff = vi.fn<ReadWorkspaceGitDiff>().mockResolvedValue({ ok: true, value: DIFF })
  const emptyChanges = (): AsyncIterable<never> => (async function* () { /* no frames */ })()
  const face = filesFace(script.list, { status: gitStatus, diff: gitDiff, subscribe: emptyChanges })(SESSION, instance.actions)
  const controller = new AbortController()
  const tabActions: MockedTabActions = {
    openResource: vi.fn<SidebarRightTabActions['openResource']>(),
    openTab: vi.fn<SidebarRightTabActions['openTab']>(),
    close: vi.fn<SidebarRightTabActions['close']>(),
  }
  const sessions = { byId: cwd === null ? {} : { [SESSION]: { cwd } } } as unknown as SessionListState
  const shared = {
    // A page tab's address is the shell's to mint; the body never reads it.
    useTabInfo: () => ({
      sidebar: { expanded: true, fullscreen: false },
      panel: { id: 'pane-1' },
      tab: {
        id: TAB, kind: 'files', contentId: 'files', title: en['type.label'], visible: true,
        navigation: { address: 'files', params, revision: 1 },
        signal: controller.signal,
        actions: tabActions,
      },
    }),
    sessionId: SESSION,
    useSessions: <S,>(sel: (s: SessionListState) => S) => sel(sessions),
    useStore: hookOf(instance),
    actions: instance.actions,
    ...face,
    t: makeTranslate(en),
  }
  return { instance, script, gitStatus, gitDiff, face, controller, tabActions, shared }
}

/** An overlay no source can describe: the default a tree body test starts from. */
const UNAVAILABLE: GitOverlayData = { available: false, byPath: {}, counts: {} }

/**
 * Mount the body.
 * @param cwd - the session's working directory as `useSessions` reports it; `null` for a session without one.
 * @param status - the overlay the change source reports; unavailable by default.
 * @param params - the navigation parameters the tab was opened with.
 */
export function mountBody(cwd: string | null = ROOT, status: GitOverlayData = UNAVAILABLE, params?: unknown): Mounted {
  const { shared, ...hands } = harness(cwd, status, params)
  const view = render(<FilesBody {...shared as unknown as FilesBodyProps} />)
  return { ...hands, view }
}
