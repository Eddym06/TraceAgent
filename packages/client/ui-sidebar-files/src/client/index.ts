/**
 * Browser half: register `files` as a right-Sidebar tab type.
 *
 * The public two-stage path, unmodified: the type into `ctx.sidebarRightTabs`,
 * the body into the keyed `sidebar.right.pane.tab` seat and the chip title into
 * the keyed `sidebar.right.pane.tab.title` seat, both under the type's `id`.
 *
 * The file split is this package's layering: what the type IS
 * (`definition.tsx`), what it keeps (`store.ts`), how it lists (`face.ts`), what
 * it draws (`FilesBody.tsx`, `FilesTitle.tsx`), what it says (`locales.ts`),
 * and this module, which only wires them together.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { FILES_ID, filesDefinition } from './definition.tsx'
import { createChangeStream, createGitStatus, createList, filesFace } from './face.ts'
import { FilesBody } from './FilesBody.tsx'
import { FilesTitle } from './FilesTitle.tsx'
import { GIT_ID, gitDefinition } from './git-definition.tsx'
import { gitFace } from './git-face.ts'
import { GitPanel } from './GitPanel.tsx'
import { GitTitle } from './GitTitle.tsx'
import { en, es, zh } from './locales.ts'
import { createFilesStore } from './store.ts'
import { createGitStore } from './git-store.ts'

export type { SidebarFilesKey } from './locales.ts'
export type { DirLevel, FilesState, FilesTabState, LevelState } from './store.ts'
export type {
  FilesInjected, FilesTreeRemote, FollowWorkspaceChanges, GitOverlayData,
  ListWorkspaceDirectory, ReadWorkspaceGit,
} from './face.ts'
export type { FilesBodyProps } from './FilesBody.tsx'
export type { GitState, GitPanelTab, GitNotice } from './git-store.ts'
export type { GitInjected, GitPanelRemote } from './git-face.ts'
export type { GitPanelProps } from './GitPanel.tsx'

/** This package's copy namespace. */
const NS = 'sidebarFiles'

/**
 * Required browser services: the tab registry, the keyed seat, the Remote
 * carrier and its namespace, and copy.
 */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles', 'remote.workspaceGit']

/**
 * Client plugin body: register the type, its dictionaries, its body, and its chip title.
 * @param ctx - client root context carrying the registry, the slots, and the Remote face.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(filesDefinition(t)), 'ui-sidebar-files: files type')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-files: dictionaries')
  ctx.effect(() => ctx.locale.register(NS, 'es', es as never), 'ui-sidebar-files: Spanish dictionary')

  const store = createFilesStore()
  const inject = filesFace(createList(ctx.remote), createGitStatus(ctx.remote), createChangeStream(ctx.remote))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: FILES_ID, locale: NS, store, inject },
    FilesBody,
  )), 'ui-sidebar-files: files tab body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: FILES_ID },
    FilesTitle,
  )), 'ui-sidebar-files: files tab title')

  const gitStore = createGitStore()
  const gitInject = gitFace(ctx.remote)
  ctx.effect(() => ctx.sidebarRightTabs.register(gitDefinition(t)), 'ui-sidebar-files: git-tree type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: GIT_ID, locale: NS, store: gitStore, inject: gitInject },
    GitPanel,
  )), 'ui-sidebar-files: git-tree tab body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: GIT_ID },
    GitTitle,
  )), 'ui-sidebar-files: git-tree tab title')
}
