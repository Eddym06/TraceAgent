/** MCP server management registered into Web Settings. */

import type {} from '@eddym06/traceagent-client-locale/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
// Type-only: pulls the command UI's Context merge (ctx.commandUi).
import type {} from '@eddym06/traceagent-client-ui-commands/client'
import { IconSettingsOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { McpOverviewSection, type McpOverviewSectionInjected } from './OverviewSection.tsx'
import { McpSettingsTab, type McpSettingsTabInjected } from './McpSettingsTab.tsx'
import { en, es, type McpLocaleKey } from './locales.ts'

export type { McpSettingsTabInjected, McpSettingsTabProps } from './McpSettingsTab.tsx'
export type { McpLocaleKey } from './locales.ts'
export type { McpOverviewSectionInjected, McpOverviewSectionProps } from './OverviewSection.tsx'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** MCP settings tab copy. */
    'settings.mcp': McpLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.mcp'

/** Services required by the Settings registration and generated Remote face. */
export const inject = ['slots', 'locale', 'remote', 'remote.mcpManager', 'settingsNavigation', 'sidebarRight']

/** Contribute the MCP tab to the Plugins settings section and the `/mcp` composer command that opens it. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-settings-mcp: dictionaries')

  const t = ctx.locale.bind(NS)
  const injected: McpSettingsTabInjected = {
    async list() {
      const result = await ctx.remote.mcpManager.listServers()
      if (!result.ok) throw new Error(`mcpManager.listServers failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async add(input) {
      const result = await ctx.remote.mcpManager.addServer(input)
      if (!result.ok) throw new Error(`mcpManager.addServer failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async remove(id) {
      const result = await ctx.remote.mcpManager.removeServer({ id })
      if (!result.ok) throw new Error(`mcpManager.removeServer failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async describe(id, description) {
      const result = await ctx.remote.mcpManager.describeServer({ id, ...description === undefined ? {} : { description } })
      if (!result.ok) throw new Error(`mcpManager.describeServer failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }

  // `/mcp` (and the composer menu's MCP row) sends the user to the MCP tab.
  ctx.inject(['commandUi'], (scope: ClientContext) => {
    scope.effect(() => scope.commandUi.register({
      name: 'mcp',
      label: () => t('commandLabel'),
      description: () => t('commandDescription'),
      icon: IconSettingsOutline16,
      available: () => true,
      ui: { kind: 'action', run: () => { ctx.settingsNavigation.open('plugins', 'mcp') } },
    }), 'ui-settings-mcp: /mcp command')
  })

  // The MCP block of the header Overview menu's MCP & Skills submenu.
  const overview: McpOverviewSectionInjected = {
    list: injected.list,
    manage: () => { ctx.settingsNavigation.open('plugins', 'mcp') },
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.overview.extensions', () => ctx.slots.register({
    name: 'sidebar.right.overview.extensions',
    id: 'mcp',
    order: 10,
    locale: NS,
    inject: () => overview,
  }, McpOverviewSection)), 'ui-settings-mcp: overview section')

  ctx.slots.inject('settings.plugins.tab', () => ctx.slots.register({
    name: 'settings.plugins.tab',
    id: 'mcp',
    order: 20,
    label: () => t('tab'),
    locale: NS,
    inject: () => injected,
  }, McpSettingsTab))
}
