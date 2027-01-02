/** The Plugins and Extensions pages, opened from the sidebar rows under New session. */

import type { Context as ClientContext } from '@eddym06/cordis'
import type { RemoteResult } from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type { MainPanelId } from '@eddym06/traceagent-client-ui-layout/client'
import { IconExtensionsOutline16, IconPlugOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-sidebar/client'
import type { PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { registerExtensions } from './extensions/register.ts'
import { en, es, type MarketplaceLocaleKey } from './locales.ts'
import { PluginsPanel, type PluginsPanelInjected } from './PluginsPanel.tsx'

export type { MarketplaceLocaleKey } from './locales.ts'
export type { ExtensionsPanelInjected, ExtensionsPanelProps } from './extensions/ExtensionsPanel.tsx'
export type { ExtensionsState } from './extensions/source.ts'
export type { PluginsPanelInjected, PluginsPanelProps } from './PluginsPanel.tsx'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Copy of the Plugins and Extensions pages. */
    marketplace: MarketplaceLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'marketplace'

/** Main panel of the connectors. */
export const PLUGINS_PANEL = 'plugins' as MainPanelId

/** Main panel of the extensions. */
export const EXTENSIONS_PANEL = 'extensions' as MainPanelId

/** Services required by the pages, the workbench tab, and the tool rows. */
export const inject = [
  'slots', 'locale', 'remote', 'remote.mcpManager', 'remote.extensionManager', 'settingsNavigation',
  'layout', 'sessions', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs',
]

/** Register both pages, their sidebar rows, and what the extensions add to the conversation. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-marketplace: dictionaries')
  const t = ctx.locale.bind(NS)
  const { mcpManager } = ctx.remote
  const value = async <T>(call: Promise<RemoteResult<T>>): Promise<T> => {
    const result = await call
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }
  const plugins: PluginsPanelInjected = {
    list: () => value(mcpManager.listServers()),
    launchers: () => value(mcpManager.checkLaunchers()),
    add: input => value(mcpManager.addServer(input)),
    remove: id => value(mcpManager.removeServer({ id })),
    manage: () => { ctx.settingsNavigation.open('plugins', 'mcp') },
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PLUGINS_PANEL, locale: NS, inject: () => plugins,
  }, PluginsPanel))
  registerExtensions(ctx, { panel: EXTENSIONS_PANEL, locale: NS, t, value })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PLUGINS_PANEL, order: 10, label: () => t('plugins'),
  }, ({ size }: PropsRuntime<'sidebar.panellist'>) => IconPlugOutline16({ size })))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: EXTENSIONS_PANEL, order: 20, label: () => t('extensions'),
  }, ({ size }: PropsRuntime<'sidebar.panellist'>) => IconExtensionsOutline16({ size })))
}
