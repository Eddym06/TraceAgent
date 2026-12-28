/**
 * What happened in a session, for an agent that was not there: what was said and which actions ran. Tool results,
 * reasoning and injected context are left out.
 * @module @eddym06/traceagent-tool-peer-sessions/view
 */

import type { ContentBlock } from '@eddym06/traceagent-llm'
import type { SessionEvent } from '@eddym06/traceagent-session'

/** One turn of a session. */
export interface TurnView {
  /** Turn number, counted from 1 within the session. */
  readonly turn: number
  /** When the turn started, in Unix epoch milliseconds. */
  readonly startedAt: number
  /** Messages and actions in order, each ready to show. */
  readonly entries: readonly string[]
  /** How the turn ended; `open` while it runs or when the app closed in the middle of it. */
  readonly ended: string
}

interface Entry { readonly seq: number; readonly callId?: string; text: string }
interface OpenTurn { readonly turn: number; readonly seq: number; readonly startedAt: number; entries: Entry[]; ended: string }

function cut(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}… (+${String(value.length - limit)} characters)`
}

/** Shorten every long text inside one argument value, so a written file or a patch does not travel whole. */
function shorten(value: unknown, limit: number): unknown {
  if (typeof value === 'string') return cut(value, limit)
  if (Array.isArray(value)) return value.map(item => shorten(item, limit))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item, limit)]))
  }
  return value
}

function action(name: string, raw: string, limit: number): string {
  let args: string
  try {
    args = JSON.stringify(shorten(JSON.parse(raw), limit))
  } catch {
    // The model may have produced arguments that are not JSON; the log keeps them as written.
    args = cut(raw, limit)
  }
  return `- ran ${name} ${args}`
}

function words(content: readonly ContentBlock[]): string {
  return content.flatMap((block) => {
    if (block.type === 'text') return [block.text.trim()]
    if (block.type === 'image' || block.type === 'file') return [`[${block.type} attached]`]
    return []
  }).filter(Boolean).join('\n')
}

/** Who wrote a user-role message, or undefined for context the app added by itself. */
function author(source: SessionEvent<'user/message'>['data']['source']): string | undefined {
  const { kind } = source as { readonly kind: string }
  if (kind === 'user') return 'User'
  return kind === 'agent-message' ? 'Another agent' : undefined
}

/**
 * Turn a session log into what was said and done.
 * @param events - the complete log in order.
 * @param argumentChars - longest text kept from one argument of an action.
 * @returns the turns in order; turns the user took back are left out.
 */
export function viewTurns(events: readonly SessionEvent[], argumentChars: number): TurnView[] {
  let turns: OpenTurn[] = []
  const add = (seq: number, text: string, callId?: string): void => {
    turns.at(-1)?.entries.push({ seq, text, ...callId === undefined ? {} : { callId } })
  }
  for (const event of events) {
    switch (event.type) {
      case 'turn/start':
        turns.push({ turn: event.data.turn, seq: event.seq, startedAt: event.time, entries: [], ended: 'open' })
        break
      case 'turn/end': {
        const open = turns.at(-1)
        if (open !== undefined) open.ended = event.data.reason.kind
        break
      }
      case 'user/message': {
        const { rewindSeq } = event.data.source as { readonly rewindSeq?: number }
        if (rewindSeq !== undefined) {
          const running = turns.at(-1)
          turns = turns.filter(turn => turn === running || turn.seq < rewindSeq)
        }
        const by = author(event.data.source)
        const said = words(event.data.content)
        if (by !== undefined && said !== '') add(event.seq, `${by}: ${said}`)
        break
      }
      case 'assistant/message': {
        const said = words(event.data.message.content)
        if (said !== '') add(event.seq, `Agent: ${said}`)
        break
      }
      case 'tool/call':
        add(event.seq, action(event.data.name, event.data.arguments, argumentChars), event.data.callId)
        break
      case 'tool/result':
        for (const block of event.data.message.content) {
          if (block.isError !== true) continue
          const failed = turns.at(-1)?.entries.find(entry => entry.callId === block.toolCallId)
          if (failed !== undefined) failed.text += ' (failed)'
        }
        break
      // Session events are merge-extensible; every other event is neither said nor done by anyone here.
      default:
    }
  }
  return turns.map(({ turn, startedAt, entries, ended }) => ({ turn, startedAt, ended, entries: entries.map(({ text }) => text) }))
}

/** A page of turns that fits the reader's budget. */
export interface TurnPage {
  /** The page text, oldest turn first. */
  readonly text: string
  /** Pass as `before_turn` to read what came before; absent when nothing did. */
  readonly older?: number
}

function render(turn: TurnView): string {
  const how = turn.ended === 'completed' ? '' : turn.ended === 'open' ? ', not finished' : `, ended: ${turn.ended}`
  return `## Turn ${String(turn.turn)} (${new Date(turn.startedAt).toISOString()}${how})\n\n${turn.entries.join('\n')}`
}

/**
 * Take the newest turns that fit.
 * @param turns - the turns to page through, oldest first.
 * @param count - most turns to return.
 * @param limit - most characters to return.
 * @returns the page; a single turn longer than the limit keeps its beginning and its end.
 */
export function pageOf(turns: readonly TurnView[], count: number, limit: number): TurnPage {
  const page: string[] = []
  let used = 0
  let index = turns.length
  while (index > 0 && page.length < count) {
    const text = render(turns[index - 1] as TurnView)
    if (page.length > 0 && used + text.length > limit) break
    index -= 1
    used += text.length + 2
    const half = Math.floor(limit / 2)
    page.unshift(text.length <= limit ? text : `${text.slice(0, half)}\n… (${String(text.length - 2 * half)} characters left out) …\n${text.slice(text.length - half)}`)
  }
  return { text: page.join('\n\n'), ...index > 0 ? { older: (turns[index] as TurnView).turn } : {} }
}
