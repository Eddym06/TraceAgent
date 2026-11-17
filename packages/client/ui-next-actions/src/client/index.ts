/**
 * Next-actions plugin, browser half: renders a recorded `propose_next_actions`
 * offer as a card and sends a chosen action as an ordinary user message.
 *
 * The card replaces the raw Tool row for this tool, and it is a Chat Node in
 * its own right, so it stays visible when compact mode folds the Turn's
 * process rows. Nothing about the offer is held Host-side: a pick becomes a
 * normal prompt through the session-scoped conversation service, and an offer
 * whose Turn is no longer the newest renders without choices.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-chat/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-tool/client'
import { NextActionsCard, type NextActionsInjected } from './NextActionsCard.tsx'
import { NEXT_ACTIONS_TOOL, nextActionsDefinition } from './next-actions.ts'
import { en, NS, type NextActionsKey, es } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Suggested next-step card copy. */
    nextActions: NextActionsKey
  }
}

/** Required services for the Definition, keyed renderers, Session scope, and copy. */
export const inject = ['uiConversation', 'slots', 'sessions', 'locale']

/** The Tool row this plugin replaces; the card carries the whole offer. */
function NextActionsToolRow(): null {
  return null
}

/**
 * Send one chosen action into its own session through the scope-addressed
 * conversation service, the same verb the composer uses.
 * @param ctx - plugin context.
 * @param sessionId - session that recorded the offer.
 * @param text - complete instruction the choice carries.
 * @returns completion; failures reject with the reason the card displays.
 */
function sendAction(ctx: ClientContext, sessionId: SessionId, text: string): Promise<void> {
  const scoped = ctx.sessions.scope(sessionId)
  if (scoped === undefined) return Promise.reject(new Error(`session ${String(sessionId)} resolved no scope`))
  const conversation = scoped.get('conversation')
  if (conversation === undefined) {
    return Promise.reject(new Error('conversation service unavailable through the session scope'))
  }
  return conversation.send(text)
}

/**
 * Register the offer Definition, its dictionaries, and both renderer halves.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.uiConversation.events.register(nextActionsDefinition)
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-next-actions: dictionaries')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'next-actions',
    locale: NS,
    inject: (): NextActionsInjected => ({
      sendAction: (sessionId, text) => sendAction(ctx, sessionId, text),
    }),
  }, NextActionsCard))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: NEXT_ACTIONS_TOOL },
    NextActionsToolRow,
  ))
}
