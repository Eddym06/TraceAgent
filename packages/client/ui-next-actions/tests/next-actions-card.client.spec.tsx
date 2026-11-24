// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { NextActionsCard, type NextActionsCardProps } from '../src/client/NextActionsCard.tsx'
import { es } from '../src/client/locales.ts'
import {
  NEXT_ACTIONS_TOOL, nextActionsDefinition, readOffer, type NextActionsChatData,
} from '../src/client/next-actions.ts'
import type {} from '../src/client/index.ts'

afterEach(cleanup)

const SESSION = 'session-1' as SessionId

const DATA: NextActionsChatData = {
  turn: 4,
  question: '¿Creo un sketch de prueba de tono para el DAC como entorno aparte?',
  detail: 'Va en firmware/experiments/dac_tone/ y no toca firmware/src/.',
  actions: [
    { label: 'Sí, crearlo', prompt: 'Sí, crea el sketch de prueba de tono para el DAC en firmware/experiments/dac_tone/.' },
    { label: 'No por ahora', decline: true },
  ],
}

/** Translate through the shipped Spanish dictionary the way the runtime seat does. */
const t = makeTranslate(es) as unknown as NextActionsCardProps['t']

interface Options {
  readonly latestTurn?: number
  readonly sendAction?: NextActionsCardProps['sendAction']
  readonly data?: NextActionsChatData
  /** Nodes the Turn recorded after the offer, in order: a kind, or a kind with its data. */
  readonly laterNodes?: readonly LaterNode[]
}

/** A node recorded after the offer; `data` is needed when the card reads its blocks. */
type LaterNode = string | { readonly kind: string; readonly data?: unknown }

const CARD_SEQ = 10

/** The snapshot slice the card reads: its Turn's nodes, where `laterNodes` come after the offer. */
function snapshotOf(turn: number, nodes: readonly LaterNode[] = []) {
  const store = new Map<string, unknown>(nodes.map((node, index) => {
    const spec = typeof node === 'string' ? { kind: node } : node
    return [`n${String(index)}`, { kind: spec.kind, data: spec.data, anchorSeq: CARD_SEQ + 1 + index }]
  }))
  store.set('card', { kind: 'next-actions', anchorSeq: CARD_SEQ })
  return {
    timeline: { turnOrder: [turn], turns: new Map() },
    locations: { getTurn: () => [...store.keys()] },
    nodes: store,
  }
}

function renderCard(options: Options = {}) {
  const sendAction = options.sendAction ?? vi.fn(() => Promise.resolve())
  const data = options.data ?? DATA
  const props = {
    node: { kind: 'next-actions', data, anchorSeq: CARD_SEQ },
    sessionId: SESSION,
    sendAction,
    t,
    useChat: (selector: (snapshot: unknown) => unknown) => selector({
      ...snapshotOf(data.turn, options.laterNodes),
      timeline: { turnOrder: [options.latestTurn ?? data.turn], turns: new Map() },
    }),
  } as unknown as NextActionsCardProps
  render(<NextActionsCard {...props} />)
  return { sendAction }
}

describe('NextActionsCard', () => {
  it('renders the offer with one button per choice', () => {
    renderCard()
    expect(screen.getByText(DATA.question)).toBeTruthy()
    expect(screen.getByText(DATA.detail as string)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sí, crearlo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'No por ahora' })).toBeTruthy()
  })

  it('sends the action prompt, not its label, and keeps the record', async () => {
    const { sendAction } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Sí, crearlo' }))
    expect(sendAction).toHaveBeenCalledWith(SESSION, 'Sí, crea el sketch de prueba de tono para el DAC en firmware/experiments/dac_tone/.')
    expect(await screen.findByText('Enviado ·')).toBeTruthy()
    expect(screen.getByText('Sí, crea el sketch de prueba de tono para el DAC en firmware/experiments/dac_tone/.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'No por ahora' })).toBeNull()
  })

  it('sends nothing when the user dismisses the offer', () => {
    const { sendAction } = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'No por ahora' }))
    expect(sendAction).not.toHaveBeenCalled()
    expect(screen.getByText('Descartada · no se envía nada')).toBeTruthy()
  })

  it('offers nothing once its turn is no longer the newest', () => {
    renderCard({ latestTurn: DATA.turn + 1 })
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Responde en el chat para continuar')).toBeTruthy()
  })

  it('steps aside when the agent keeps working after the offer, and stays when only the footer follows', () => {
    renderCard({ laterNodes: [{ kind: 'assistant-step', data: { blocks: [{ kind: 'tool-call' }] } }] })
    expect(screen.queryByText(DATA.question)).toBeNull()
    cleanup()
    renderCard({ laterNodes: ['turn-tail', 'turn-process'] })
    expect(screen.getByRole('button', { name: 'Sí, crearlo' })).toBeTruthy()
  })

  it('stays visible when a later text-only assistant-step follows as the closing message', () => {
    renderCard({ laterNodes: [{ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: 'Listo.' }] } }] })
    expect(screen.getByRole('button', { name: 'Sí, crearlo' })).toBeTruthy()
  })

  it('stays visible when the closing text-only step is followed by the footer', () => {
    renderCard({
      laterNodes: [
        { kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: 'Listo.' }] } },
        'turn-tail',
      ],
    })
    expect(screen.getByRole('button', { name: 'Sí, crearlo' })).toBeTruthy()
  })

  it('is hidden when a later assistant-step carries a tool-call block', () => {
    renderCard({
      laterNodes: [{ kind: 'assistant-step', data: { blocks: [{ kind: 'text', text: 'Reviso.' }, { kind: 'tool-call' }] } }],
    })
    expect(screen.queryByText(DATA.question)).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('is hidden when a later next-actions node supersedes it', () => {
    renderCard({ laterNodes: ['next-actions'] })
    expect(screen.queryByText(DATA.question)).toBeNull()
  })

  it('stays non-actionable while its turn is still open', () => {
    const sendAction = vi.fn(() => Promise.resolve())
    const props = {
      node: { kind: 'next-actions', data: DATA, anchorSeq: CARD_SEQ },
      sessionId: SESSION,
      sendAction,
      t,
      useChat: (selector: (snapshot: unknown) => unknown) => selector({
        ...snapshotOf(DATA.turn),
        timeline: {
          turnOrder: [DATA.turn],
          turns: new Map([[DATA.turn, { status: 'open' }]]),
        },
      }),
    } as unknown as NextActionsCardProps
    render(<NextActionsCard {...props} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps the choices after a rejected send and reports the reason', async () => {
    const sendAction = vi.fn(() => Promise.reject(new Error('transport closed')))
    renderCard({ sendAction })
    fireEvent.click(screen.getByRole('button', { name: 'Sí, crearlo' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('No se pudo enviar: transport closed')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sí, crearlo' })).toBeTruthy()
  })
})

interface DefinitionContext {
  state: unknown
  start?: unknown
  key: string
  id: string
  location?: unknown
}

function viewNode(state: unknown, start: unknown = { event: { seq: 9 }, location: { kind: 'turn' } }) {
  const context = { state, start, key: 'next-actions:1', id: 'call-1' } satisfies DefinitionContext
  return nextActionsDefinition.buildViewNode?.(context as never) ?? null
}

describe('next-actions Definition', () => {
  it('claims only its own tool calls and pairs every result by call id', () => {
    expect(nextActionsDefinition.match({
      type: 'tool/call', seq: 3, data: { callId: 'call-1', name: NEXT_ACTIONS_TOOL, arguments: '{}', turn: 1, step: 1 },
    } as never)).toEqual({ id: 'call-1', role: 'start' })
    expect(nextActionsDefinition.match({
      type: 'tool/call', seq: 4, data: { callId: 'call-2', name: 'read', arguments: '{}', turn: 1, step: 1 },
    } as never)).toBeNull()
    expect(nextActionsDefinition.match({
      type: 'tool/result',
      seq: 5,
      surfaceOp: 'append',
      data: { message: { content: [], source: { callId: 'call-1' } }, turn: 1, step: 1 },
    } as never)).toEqual({ id: 'call-1', role: 'update' })
  })

  it('publishes a process-independent card from the recorded arguments', () => {
    const node = viewNode({ turn: 4, argsRaw: JSON.stringify(DATA), seq: 9, failed: false })
    expect(node).toMatchObject({
      kind: 'next-actions',
      target: 'chat',
      anchorSeq: 9,
      processIndependent: true,
      visibility: 'visible',
      data: { turn: 4, question: DATA.question, actions: DATA.actions },
    })
  })

  it('renders nothing for a failed call or unreadable arguments', () => {
    expect(viewNode({ turn: 4, argsRaw: JSON.stringify(DATA), seq: 9, failed: true })).toBeNull()
    expect(viewNode({ turn: 4, argsRaw: '{', seq: 9, failed: false })).toBeNull()
    expect(viewNode(undefined)).toBeNull()
  })
})

describe('readOffer', () => {
  it('reads a complete offer', () => {
    expect(readOffer(JSON.stringify(DATA))).toEqual({
      question: DATA.question, detail: DATA.detail, actions: DATA.actions,
    })
  })

  it('rejects malformed records instead of guessing', () => {
    expect(readOffer('{')).toBeUndefined()
    expect(readOffer(JSON.stringify({ question: '', actions: [] }))).toBeUndefined()
    expect(readOffer(JSON.stringify({
      question: 'Go?', actions: [{ label: 'A', prompt: 'a' }, { label: 'B', prompt: 'b' }, { label: 'C', prompt: 'c' }, { label: 'D', prompt: 'd' }],
    }))).toBeUndefined()
    expect(readOffer(JSON.stringify({ question: 'Go?', actions: [{ label: 'No', decline: true, prompt: 'x' }] }))).toBeUndefined()
  })
})
