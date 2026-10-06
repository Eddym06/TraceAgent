/** InterAgent composer action registered next to the access selector. */

import type {} from '@eddym06/traceagent-client-locale/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { InterAgentAction, type InterAgentInjected } from './InterAgentAction.tsx'
import { en, es, zh, type InterAgentLocaleKey } from './locales.ts'

export type { InterAgentActionProps, InterAgentInjected } from './InterAgentAction.tsx'
export type { InterAgentLocaleKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** InterAgent action and popup copy. */
    'inter-agent': InterAgentLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'inter-agent'

/** Services required by the composer slot and the generated Remote face. */
export const inject = ['slots', 'locale', 'remote', 'remote.interAgentLink']

/** Contribute the InterAgent icon to the composer's left tool row. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-inter-agent: dictionaries')
  ctx.effect(() => ctx.locale.register(NS, 'es', es as never), 'ui-inter-agent: Spanish dictionary')

  const injected: InterAgentInjected = {
    async state() {
      const result = await ctx.remote.interAgentLink.getState()
      if (!result.ok) throw new Error(`interAgentLink.getState failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async open() {
      const result = await ctx.remote.interAgentLink.openLink()
      if (!result.ok) throw new Error(`interAgentLink.openLink failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async close() {
      const result = await ctx.remote.interAgentLink.closeLink()
      if (!result.ok) throw new Error(`interAgentLink.closeLink failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async join(link) {
      const result = await ctx.remote.interAgentLink.joinLink({ link })
      if (!result.ok) throw new Error(`interAgentLink.joinLink failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'inter-agent',
    order: 10,
    locale: NS,
    inject: () => injected,
  }, InterAgentAction))
}
