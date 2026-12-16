/**
 * Chat Definition of one `show_widget` call: a Chat Node of its own, so the drawing
 * stays visible when compact mode folds the Turn's process rows.
 */
import { isAppendSurfaceEvent } from '@eddym06/traceagent-session/surface'
import type { ChatConversationViewNode } from '@eddym06/traceagent-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@eddym06/traceagent-client-ui-conversation/client'

/** Wire name of the tool whose calls this Definition claims. */
export const WIDGET_TOOL = 'show_widget'

/** Payload of one rendered drawing. */
export interface WidgetChatData {
  readonly title: string
  readonly code: string
}

declare module '@eddym06/traceagent-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One recorded drawing. */
    widget: WidgetChatData
  }
}

interface WidgetState {
  readonly argsRaw: string
  readonly seq: number
  readonly failed: boolean
}

/**
 * Read one drawing from the call's recorded arguments.
 * @param argsRaw - raw model arguments exactly as logged.
 * @returns the drawing, or undefined when the record is malformed.
 */
export function readWidget(argsRaw: string): WidgetChatData | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  } catch {
    return undefined
  }
  const record = parsed as { title?: unknown; code?: unknown } | null
  if (typeof record?.title !== 'string' || typeof record.code !== 'string') return undefined
  const title = record.title.trim()
  return title === '' || record.code.trim() === '' ? undefined : { title, code: record.code }
}

/** One Chat Node per successful call, derived from the log alone so replay shows the same drawing. */
export const widgetDefinition: ConversationNodeDefinition<WidgetState> = {
  kind: 'widget',
  target: 'chat',
  /* jscpd:ignore-start -- the tool-call node lifecycle mirrors ui-next-actions; each card is a standalone client plugin. */
  match: (event) => {
    if (event.type === 'tool/call' && event.data.name === WIDGET_TOOL) {
      return { id: String(event.data.callId), role: 'start' }
    }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'tool/call') throw new Error('widget start requires tool/call')
    return { argsRaw: match.event.data.arguments, seq: match.event.seq, failed: false }
  },
  update: (context, match) => {
    if (match.event.type !== 'tool/result') return context.state
    return match.event.data.message.content.some(block => block.isError === true)
      ? { ...context.state, failed: true }
      : context.state
  },
  buildViewNode: (context): ChatConversationViewNode | null => {
    const state = context.state
    if (state === undefined || state.failed || context.start === undefined) return null
    const widget = readWidget(state.argsRaw)
    if (widget === undefined) return null
    /* jscpd:ignore-end */
    return {
      key: context.key, kind: 'widget', id: context.id, target: 'chat', anchorSeq: state.seq,
      location: context.start.location, visibility: 'visible', processIndependent: true, data: widget,
    }
  },
}
