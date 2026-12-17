/**
 * Context half: the Overview rail's Context row, which opens downward onto the context occupancy, the
 * tokens the MCP servers' tool definitions cost, and the tokens the skill catalog costs.
 *
 * The row registers into `sidebar.right.overview.more`, the seat the Overview rail draws its secondary rows from. It reads
 * the session's `contextPressure` and `contextBreakdown` projections and, when opened, the profile's MCP rows through
 * the `mcpManager` Remote and the installed skills through the `skillManager` Remote.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { ContextSection } from './ContextSection.tsx'
import { en, NS, es } from './locales.ts'

export type { SidebarContextKey } from './locales.ts'
export type { ContextProps, ContextSource } from './ContextBody.tsx'
export { contextOccupancy } from './context-occupancy.ts'
export type { ContextOccupancy } from './context-occupancy.ts'

/** Required services: slots, locale, and the MCP and skill manager Remotes. */
export const inject = ['slots', 'locale', 'remote', 'remote.mcpManager', 'remote.skillManager']

/**
 * Client plugin body: register the dictionaries and the Overview row.
 * @param ctx - client root context carrying the slots, the locale and the Remote.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-sidebar-context: dictionaries')

  const source = {
    async list() {
      const result = await ctx.remote.mcpManager.listServers()
      if (!result.ok) throw new Error(`mcpManager.listServers failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async listSkills() {
      const result = await ctx.remote.skillManager.listSkills()
      if (!result.ok) throw new Error(`skillManager.listSkills failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }
  // The Context row, after Review, Files and the MCP & Skills submenu in the Overview rail.
  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.more', () => ctx.slots.register({
    name: 'sidebar.right.overview.more',
    id: 'context',
    order: 10,
    locale: NS,
    inject: () => source,
  }, ContextSection)), 'ui-sidebar-context: overview row')
}
