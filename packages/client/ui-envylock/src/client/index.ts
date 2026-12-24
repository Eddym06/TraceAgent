/**
 * EnvyLock, browser half: the card above the composer when an agent asks for a
 * stored value, and the Settings section that lists what is stored.
 * Export discipline: packages/client/AGENTS.md.
 */

import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-remotes/client'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type { PendingInteractionPublisher } from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-settings/client'
import type { TypertClientEventListener } from '@eddym06/traceagent-typert-protocol'
import { OpenForms, PendingForm } from './contract.ts'
import type { EnvyLockFormInjected } from './contract.ts'
import { EnvyLockForm } from './EnvyLockForm.tsx'
import { EnvyLockSection } from './EnvyLockSection.tsx'
import type { EnvyLockSectionInjected } from './EnvyLockSection.tsx'
import { en, es } from './locales.ts'
import type { EnvyLockLocaleKey } from './locales.ts'

export type { EnvyLockFormInjected, EnvyLockFormProps, FormDraft, FormRequest, PendingForm } from './contract.ts'
export type { EnvyLockSectionInjected, EnvyLockSectionProps } from './EnvyLockSection.tsx'
export type { EnvyLockLocaleKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** EnvyLock form and Settings section copy. */
    envylock: EnvyLockLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'envylock'

type FormListener = TypertClientEventListener<'envylock/request'>

/** Rejection that hands an unanswered form to the next listener when this plugin unloads. */
const DELEGATED = new Error('the EnvyLock form was withdrawn')

/** Services of the form (sessions, uiSession) and of the Settings section (its Remote). */
export const inject = ['sessions', 'remote', 'remote.envylockManager', 'uiSession', 'slots', 'locale']

/** Show one form until the user answers it, the Host withdraws it, or this plugin unloads. */
async function present(
  sessionId: PendingForm['sessionId'],
  request: Parameters<FormListener>[0],
  next: Parameters<FormListener>[1],
  publish: PendingInteractionPublisher<PendingForm>,
  open: OpenForms,
): ReturnType<FormListener> {
  const form = new PendingForm(sessionId, request)
  const { signal } = request
  const closed = Promise.withResolvers<void>()
  const remove = publish(form, async () => {
    form.withdraw(DELEGATED)
    await closed.promise
  })
  const hide = open.add(form)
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
    hide()
    remove()
    closed.resolve()
  }
}

/**
 * Register the copy, the form card, and the Settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, es }), 'ui-envylock: dictionaries')

  const open = new OpenForms()
  // Marks the session as waiting. An approval or a question stops the agent and this form does not, so they go first.
  const publish = ctx.uiSession.registerPendingInteraction<PendingForm>(() => -1)
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'envylock',
    // Above the goal (3), so it stays in view when the dock scrolls.
    order: 1,
    locale: NS,
    inject: (sessionId): EnvyLockFormInjected => ({ hooks: { openForm: open.of(sessionId) } }),
  }, EnvyLockForm))
  ctx.remote.$on('envylock/request', function (request, next) {
    const sessionId = ctx.sessions.scopeOf(this)
    return sessionId === undefined ? next() : present(sessionId, request, next, publish, open)
  })

  const t = ctx.locale.bind(NS)
  const section: EnvyLockSectionInjected = {
    async list() {
      const result = await ctx.remote.envylockManager.listEntries()
      if (!result.ok) throw new Error(result.error.message)
      return result.value
    },
    async remove(place) {
      const result = await ctx.remote.envylockManager.removeEntry(place)
      if (!result.ok) throw new Error(result.error.message)
    },
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'envylock',
    // Right below Memory (16), which holds the note about these values.
    order: 17,
    label: () => t('settingsNav'),
    locale: NS,
    inject: () => section,
  }, EnvyLockSection))
}
