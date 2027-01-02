/** Registers the Extensions page, the Agent3D workbench tab, and the rows of its calls. */

import type { Context as ClientContext } from '@eddym06/cordis'
import type { ExtensionView, RemoteResult } from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type { TranslateNS } from '@eddym06/traceagent-client-locale/client'
import type { MainPanelId } from '@eddym06/traceagent-client-ui-layout/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type {} from '@eddym06/traceagent-client-ui-tool/client'
import type {} from '@eddym06/traceagent-client-ui-workspace/client'
import { Agent3DLogo } from './Agent3DLogo.tsx'
import { Agent3DRow, type Agent3DRowInjected } from './Agent3DRow.tsx'
import { ExtensionsPanel, type ExtensionsPanelInjected } from './ExtensionsPanel.tsx'
import { ExtensionsSource } from './source.ts'
import { Workbench, WorkbenchTitle, type WorkbenchInjected } from './Workbench.tsx'

/** Kind of the workbench tab. */
export const WORKBENCH_KIND = 'agent3d'

/** Identity of the tab type, and the key of its seats. */
export const WORKBENCH_ID = '@eddym06/traceagent-client-ui-marketplace/agent3d'

/** Key under which one row serves every tool of the server. */
export const TOOLS_KEY = 'mcp__agent3d'

/** How long the conversation may take to be on screen after the page is left. */
const SEAT_TRIES = 100
const SEAT_STEP_MS = 100

/** Names under which a page is on the computer that serves it. */
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]']

/** What the page shell around this feature decides. */
export interface ExtensionsOptions {
  /** Main panel of the Extensions page. */
  panel: MainPanelId
  /** Dictionary namespace. */
  locale: 'marketplace'
  /** Translate in that namespace. */
  t: TranslateNS<'marketplace'>
  /** Unwrap a Remote answer. */
  value: <T>(call: Promise<RemoteResult<T>>) => Promise<T>
}

/**
 * Register everything the extensions show.
 * @param ctx - client context with the services named by the plugin.
 * @param options - the page's place and words.
 */
export function registerExtensions(ctx: ClientContext, options: ExtensionsOptions): void {
  const { panel, locale, t, value } = options
  const { extensionManager } = ctx.remote
  const source = new ExtensionsSource(() => value(extensionManager.listExtensions()))
  const act = (call: () => Promise<RemoteResult<ExtensionView>>) => () => source.run(() => value(call()))
  const id = 'agent3d' as const
  const connect = () => ({ id, copy: { header: t('ext.name'), allow: t('ext.allow'), refuse: t('ext.refuse') } })
  const open = act(() => extensionManager.openExtension(connect()))

  const openWorkbench = (): void => { ctx.sidebarRight.openTab(WORKBENCH_KIND) }
  let waiting: ReturnType<typeof setTimeout> | undefined
  ctx.effect(() => () => { clearTimeout(waiting) }, 'ui-marketplace: wait for the conversation')
  const showWorkbench = (): void => {
    if (ctx.sessions.list.getSnapshot().current === undefined) ctx.uiWorkspace.startSession()
    else ctx.layout.selectPanel(null)
    clearTimeout(waiting)
    const attempt = (left: number): void => {
      try {
        openWorkbench()
      } catch (error) {
        // The column belongs to the conversation, which is not on screen yet.
        if (left > 0) waiting = setTimeout(() => { attempt(left - 1) }, SEAT_STEP_MS)
        else ctx.logger.warn(`ui-marketplace: the workbench could not be shown: ${String(error)}`)
      }
    }
    attempt(SEAT_TRIES)
  }

  const page: ExtensionsPanelInjected = {
    hooks: { extensions: source },
    install: act(() => extensionManager.installExtension(connect())),
    open,
    uninstall: act(() => extensionManager.uninstallExtension({ id })),
    disconnect: act(() => extensionManager.disconnectExtension({ id })),
    cancel: act(() => extensionManager.cancelExtension({ id })),
    showWorkbench,
  }
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel, locale, inject: () => page }, ExtensionsPanel))

  const workbench: WorkbenchInjected = {
    hooks: { extensions: source },
    local: LOCAL_HOSTS.includes(window.location.hostname),
    open,
    showExtensions: () => { ctx.layout.selectPanel(panel) },
    enlarge: (address) => { window.open(address, '_blank', 'noopener') },
  }
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: WORKBENCH_ID,
    kind: WORKBENCH_KIND,
    priority: 'builtin',
    title: () => t('ext.name'),
    guide: [{ order: 30, title: () => t('ext.name'), description: () => t('ext.guide'), icon: Agent3DLogo }],
  }), 'ui-marketplace: Agent3D tab type')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: WORKBENCH_ID, locale, inject: () => workbench,
  }, Workbench))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: WORKBENCH_ID,
  }, WorkbenchTitle))

  const shown = new Set<string>()
  const row: Agent3DRowInjected = {
    open: openWorkbench,
    openOnce: (sessionId) => {
      if (shown.has(sessionId)) return
      shown.add(sessionId)
      openWorkbench()
    },
  }
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: TOOLS_KEY, locale, inject: () => row,
  }, Agent3DRow))
}
