/** Remote-control composer action registered next to the access selector. */

import type {} from '@eddym06/traceagent-client-locale/client'
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { RemoteAccessAction, type RemoteAccessInjected } from './RemoteAccessAction.tsx'
import { en, es, type RemoteAccessLocaleKey } from './locales.ts'

export type { RemoteAccessActionProps, RemoteAccessInjected } from './RemoteAccessAction.tsx'
export type { RemoteAccessLocaleKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Remote-control action and popup copy. */
    'remote-access': RemoteAccessLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'remote-access'

/** Services required by the composer slot and the generated Remote face. */
export const inject = ['slots', 'locale', 'remote', 'remote.remoteAccess']

/** Contribute the remote-control icon to the composer's left tool row. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-remote-access: dictionaries')

  const injected: RemoteAccessInjected = {
    async state() {
      const result = await ctx.remote.remoteAccess.getState({ baseUrl: globalThis.location.origin })
      if (!result.ok) throw new Error(`remoteAccess.getState failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async pair(label) {
      const result = await ctx.remote.remoteAccess.pairDevice({ label, baseUrl: globalThis.location.origin })
      if (!result.ok) throw new Error(`remoteAccess.pairDevice failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async revoke(id) {
      const result = await ctx.remote.remoteAccess.revokeDevice({ id })
      if (!result.ok) throw new Error(`remoteAccess.revokeDevice failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async startTunnel() {
      const result = await ctx.remote.remoteAccess.startTunnel()
      if (!result.ok) throw new Error(`remoteAccess.startTunnel failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
    async stopTunnel() {
      const result = await ctx.remote.remoteAccess.stopTunnel()
      if (!result.ok) throw new Error(`remoteAccess.stopTunnel failed: ${result.error.code}: ${result.error.message}`)
      return result.value
    },
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'remote-access',
    order: 10,
    locale: NS,
    inject: () => injected,
  }, RemoteAccessAction))
}
