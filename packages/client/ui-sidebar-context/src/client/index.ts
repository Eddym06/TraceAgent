/**
 * Context half: register `context` as a right-Sidebar tab type, with an Overview menu row that opens it.
 *
 * Two-stage registration as `ui-sidebar-browser` does it: the type into `ctx.sidebarRightTabs`, the body into the
 * keyed `sidebar.right.pane.tab` seat and the chip title into `sidebar.right.pane.tab.title`, both under the
 * type's `id`. The body reads the session's `contextPressure` and `contextBreakdown` projections and the
 * profile's MCP rows through the `mcpManager` Remote.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { CONTEXT_ID, CONTEXT_KIND, contextDefinition } from './definition.tsx'
import { createContextBody } from './ContextBody.tsx'
import { ContextTitle } from './ContextTitle.tsx'
import { ContextOverviewRow } from './OverviewRow.tsx'
import { en, NS, es } from './locales.ts'

export type { SidebarContextKey } from './locales.ts'
export type { ContextBodyProps, ContextBodySource } from './ContextBody.tsx'
export type { ContextOverviewRowInjected, ContextOverviewRowProps } from './OverviewRow.tsx'
export { contextOccupancy } from './context-occupancy.ts'
export type { ContextOccupancy } from './context-occupancy.ts'

/** Required services: the tab registry, slots, locale, the sidebar, and the MCP manager Remote. */
export const inject = ['slots', 'locale', 'remote', 'remote.mcpManager', 'sidebarRight', 'sidebarRightTabs']

/**
 * Client plugin body: register the type, its dictionaries, its body, its chip title, and the Overview row.
 * @param ctx - client root context carrying the registry, the slots, and the Remote.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(contextDefinition(t)), 'ui-sidebar-context: context type')
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-sidebar-context: dictionaries')

  const ContextBody = createContextBody({
    async list() {
      const result = await ctx.remote.mcpManager.listServers()
      if (!result.ok) throw new Error(`mcpManager.listServers failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  })
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: CONTEXT_ID, locale: NS },
    ContextBody,
  )), 'ui-sidebar-context: context tab body')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: CONTEXT_ID },
    ContextTitle,
  )), 'ui-sidebar-context: context tab title')

  // The Context row, below MCP & Skills in the header's Overview menu.
  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.more', () => ctx.slots.register({
    name: 'sidebar.right.overview.more',
    id: 'context',
    order: 10,
    locale: NS,
    inject: () => ({ open: (sessionId) => { ctx.sidebarRight.openTabIn(sessionId, CONTEXT_KIND) } }),
  }, ContextOverviewRow)), 'ui-sidebar-context: overview row')
}
