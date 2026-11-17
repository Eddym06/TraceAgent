/**
 * Chat Definition and wire readers for one `propose_next_actions` offer.
 *
 * The card is a Chat Node of its own, not a Tool row: a suggestion closes the
 * turn the way its closing prose does, so it stays visible when compact mode
 * folds the Turn's process rows into a disclosure.
 */
import { isAppendSurfaceEvent } from '@eddym06/traceagent-session/surface'
import type { ChatConversationViewNode } from '@eddym06/traceagent-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@eddym06/traceagent-client-ui-conversation/client'

/** Wire name of the tool whose calls this Definition claims. */
export const NEXT_ACTIONS_TOOL = 'propose_next_actions'

/** Longest question one offer may carry, matching the tool's own limit. */
const MAX_QUESTION = 240
/** Longest detail line one offer may carry, matching the tool's own limit. */
const MAX_DETAIL = 500
/** Most actions one offer may carry, matching the tool's own limit. */
const MAX_ACTIONS = 3

/** One choice of a recorded offer. */
export interface NextActionChoice {
  /** Text the user reads and picks. */
  readonly label: string
  /** Message sent when the user chooses it; absent on a decline choice. */
  readonly prompt?: string
  /** Whether choosing it only dismisses the offer. */
  readonly decline?: boolean
}

/** Payload of one rendered offer. */
export interface NextActionsChatData {
  /** Turn that recorded the offer; older turns render it without actions. */
  readonly turn: number
  /** The choice offered, phrased as a next step. */
  readonly question: string
  /** What the step changes, or why it is worth doing. */
  readonly detail?: string
  /** Choices in recording order, recommended first. */
  readonly actions: readonly NextActionChoice[]
}

declare module '@eddym06/traceagent-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One recorded next-step offer. */
    'next-actions': NextActionsChatData
  }
}

/** Fold state: the recorded call, plus whether its own execution failed. */
interface NextActionsState {
  readonly turn: number
  readonly argsRaw: string
  /** Seq of the `tool/call` event, which anchors the rendered node. */
  readonly seq: number
  /** Set when the tool call itself failed, so no offer is rendered. */
  readonly failed: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One non-empty string within its length limit. */
function boundedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' || trimmed.length > limit ? undefined : trimmed
}

/** One choice from its recorded arguments; undefined when malformed. */
function choiceOf(value: unknown): NextActionChoice | undefined {
  if (!isRecord(value)) return undefined
  const label = boundedText(value.label, 48)
  if (label === undefined) return undefined
  if (value.decline === true) return value.prompt === undefined ? { label, decline: true } : undefined
  const prompt = boundedText(value.prompt, 1000)
  return prompt === undefined ? undefined : { label, prompt }
}

/**
 * Read one offer from the call's recorded arguments.
 * @param argsRaw - raw model arguments exactly as logged.
 * @returns the renderable offer, or undefined when the record is malformed.
 */
export function readOffer(argsRaw: string): Omit<NextActionsChatData, 'turn'> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined
  const question = boundedText(parsed.question, MAX_QUESTION)
  const detail = parsed.detail === undefined ? undefined : boundedText(parsed.detail, MAX_DETAIL)
  if (question === undefined) return undefined
  if (parsed.detail !== undefined && detail === undefined) return undefined
  if (!Array.isArray(parsed.actions) || parsed.actions.length === 0 || parsed.actions.length > MAX_ACTIONS) return undefined
  const actions: NextActionChoice[] = []
  for (const entry of parsed.actions) {
    const choice = choiceOf(entry)
    if (choice === undefined) return undefined
    actions.push(choice)
  }
  return { question, ...detail === undefined ? {} : { detail }, actions }
}

/**
 * Turn-local record of every next-step offer, published as one Chat Node per
 * recorded call. It reads only `tool/call` arguments and the paired result's
 * failure flag, so replay reproduces the identical card.
 */
export const nextActionsDefinition: ConversationNodeDefinition<NextActionsState> = {
  kind: 'next-actions',
  target: 'chat',
  match: (event) => {
    if (event.type === 'tool/call' && event.data.name === NEXT_ACTIONS_TOOL) {
      return { id: String(event.data.callId), role: 'start' }
    }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'tool/call') throw new Error('next-actions start requires tool/call')
    return {
      turn: match.event.data.turn,
      argsRaw: match.event.data.arguments,
      seq: match.event.seq,
      failed: false,
    }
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
    const offer = readOffer(state.argsRaw)
    if (offer === undefined) return null
    return {
      key: context.key,
      kind: 'next-actions',
      id: context.id,
      target: 'chat',
      anchorSeq: state.seq,
      location: context.start.location,
      visibility: 'visible',
      processIndependent: true,
      data: { turn: state.turn, ...offer },
    }
  },
}
