/** Workspace memory management registered into Web Settings, right after Plugins. */

import type {} from '@eddym06/traceagent-client-locale/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-api-remotes/client'
import { MemorySection } from './MemorySection.tsx'
import type { MemorySectionInjected } from './MemorySection.tsx'
import { en, es } from './locales.ts'
import type { MemoryLocaleKey } from './locales.ts'

export type { MemorySectionInjected, MemorySectionProps } from './MemorySection.tsx'
export type { MemoryLocaleKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Memory settings section copy. */
    'settings.memory': MemoryLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.memory'

/** Services required by the Settings registration and generated Remote face. */
export const inject = ['slots', 'locale', 'remote', 'remote.agentMemoryManager']

/** Contribute the Memory section to Web Settings, right after Plugins. */
export function apply(ctx: ClientContext): void {
  // Single-locale form: see the doc comment on `locales.ts`'s `en` export.
  ctx.effect(() => ctx.locale.register(NS, 'en', en), 'ui-settings-memory: copy dictionary')
  ctx.effect(() => ctx.locale.register(NS, 'es', es as never), 'ui-settings-memory: Spanish dictionary')

  const t = ctx.locale.bind(NS)
  const injected: MemorySectionInjected = {
    async listWorkspaces() {
      const result = await ctx.remote.agentMemoryManager.listWorkspaces()
      if (!result.ok) throw new Error(`agentMemoryManager.listWorkspaces failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async listEntries(workspaceId) {
      const result = await ctx.remote.agentMemoryManager.listEntries({ workspaceId })
      if (!result.ok) throw new Error(`agentMemoryManager.listEntries failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async remember(workspaceId, text, id) {
      const result = await ctx.remote.agentMemoryManager.rememberEntry({ workspaceId, text, ...id === undefined ? {} : { id } })
      if (!result.ok) throw new Error(`agentMemoryManager.rememberEntry failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async forget(workspaceId, id) {
      const result = await ctx.remote.agentMemoryManager.forgetEntry({ workspaceId, id })
      if (!result.ok) throw new Error(`agentMemoryManager.forgetEntry failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'agent-memory',
    // Between Plugins (15) and Agent Presets (20): right below Plugins in the nav list.
    order: 16,
    label: () => t('nav'),
    locale: NS,
    inject: () => injected,
  }, MemorySection))
}
