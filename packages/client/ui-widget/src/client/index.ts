/**
 * Widget plugin, browser half: shows each recorded `show_widget` call as a drawing
 * in the chat, in place of its Tool row.
 */
import type { Context as ClientContext } from '@eddym06/cordis'
import type {} from '@eddym06/traceagent-api-session-controller/client'
import type {} from '@eddym06/traceagent-client-locale/client'
import type {} from '@eddym06/traceagent-client-ui-chat/client'
import type {} from '@eddym06/traceagent-client-ui-renderer/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type {} from '@eddym06/traceagent-client-ui-tool/client'
import { WidgetCard } from './WidgetCard.tsx'
import { WIDGET_TOOL, widgetDefinition } from './widget.ts'
import { en, es, NS, type WidgetKey } from './locales.ts'

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Drawing card copy. */
    widget: WidgetKey
  }
}

/** Required services for the Definition, keyed renderers, and copy. */
export const inject = ['uiConversation', 'slots', 'locale']

/** The Tool row this plugin replaces; the card carries the drawing. */
function WidgetToolRow(): null {
  return null
}

/**
 * Register the Definition, dictionaries, and both renderer halves.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.uiConversation.events.register(widgetDefinition)
  ctx.effect(() => ctx.locale.register(NS, { es, en }), 'ui-widget: dictionaries')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'widget', locale: NS },
    WidgetCard,
  ))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: WIDGET_TOOL },
    WidgetToolRow,
  ))
}
