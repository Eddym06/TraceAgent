/**
 * EnvyClock, browser half: the form that takes over the composer when an agent
 * asks for a stored value, and the Settings section that lists what is stored.
 * Export discipline: packages/client/AGENTS.md.
 */

import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type { ISessions } from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type { ComposerChainProps } from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type { PendingInteractionPublisher } from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type { TypertClientEventListener } from '@eddym06/traceagent-typert-protocol'
import { PendingForm } from './contract.ts'
import { EnvyClockForm } from './EnvyClockForm.tsx'
import { EnvyClockSection } from './EnvyClockSection.tsx'
import type { EnvyClockSectionInjected } from './EnvyClockSection.tsx'
import { en, es } from './locales.ts'
import type { EnvyClockLocaleKey } from './locales.ts'

export type { EnvyClockFormProps, FormRequest, PendingForm } from './contract.ts'
export type { EnvyClockSectionInjected, EnvyClockSectionProps } from './EnvyClockSection.tsx'
export type { EnvyClockLocaleKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** EnvyClock form and Settings section copy. */
    envyclock: EnvyClockLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'envyclock'

type FormListener = TypertClientEventListener<'envyclock/request'>

/** Rejection that hands an unanswered form to the next listener when this plugin unloads. */
const DELEGATED = new Error('the EnvyClock form was withdrawn')

/** Services of the form (sessions, uiSession) and of the Settings section (its Remote). */
export const inject = ['sessions', 'remote', 'remote.envyclockManager', 'uiSession', 'slots', 'locale']

/** Show one form until the user answers it, the Host withdraws it, or this plugin unloads. */
async function present(
  sessionId: PendingForm['sessionId'],
  request: Parameters<FormListener>[0],
  next: Parameters<FormListener>[1],
  publish: PendingInteractionPublisher<PendingForm>,
): ReturnType<FormListener> {
  const form = new PendingForm(sessionId, request)
  const { signal } = request
  const closed = Promise.withResolvers<void>()
  const remove = publish(form, async () => {
    form.withdraw(DELEGATED)
    await closed.promise
  })
  const abort = (): void => { form.withdraw(signal?.reason) }
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted === true) abort()
  try {
    return await form.result
  } catch (error) {
    if (error === DELEGATED) return await next()
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    remove()
    closed.resolve()
  }
}

/**
 * Register the copy, the composer form, and the Settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, es }), 'ui-envyclock: dictionaries')

  const publish = ctx.uiSession.registerPendingInteraction<PendingForm>(() => 1)
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer',
    select: ({ pendingInteraction }: ComposerChainProps): PendingForm | null =>
      pendingInteraction instanceof PendingForm ? pendingInteraction : null,
    locale: NS,
  }, EnvyClockForm))
  ctx.remote.$on('envyclock/request', function (request, next) {
    const sessionId = (ctx.sessions as ISessions).scopeOf(this)
    return sessionId === undefined ? next() : present(sessionId, request, next, publish)
  })

  const t = ctx.locale.bind(NS)
  const section: EnvyClockSectionInjected = {
    async list() {
      const result = await ctx.remote.envyclockManager.listEntries()
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    },
    async remove(place) {
      const result = await ctx.remote.envyclockManager.removeEntry(place)
      if (!result.ok) throw new Error(result.error.message)
    },
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'envyclock',
    // Right below Memory (16), which holds the note about these values.
    order: 17,
    label: () => t('settingsNav'),
    locale: NS,
    inject: () => section,
  }, EnvyClockSection))
}
