import { describe, expect, it } from 'vitest'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { placeOffersLast } from '../src/client/chat/closing-offers.ts'

type NodeStore = Parameters<typeof placeOffersLast>[1]

function turnLocation(turn: number) {
  return {
    kind: 'turn' as const,
    turn: {
      turn,
      status: 'closed' as const,
      start: { seq: turn * 100, time: 1000 },
      end: { seq: turn * 100 + 99, time: 2000 },
      steps: [],
      data: { get: () => undefined, subscribe: () => () => {} },
    },
  }
}

function stepLocation(turn: number) {
  return turnLocation(turn)
}

function node(key: string, kind: string, location: ReturnType<typeof turnLocation>): ChatNode {
  return { key, kind, anchorSeq: 0, location, data: {} } as unknown as ChatNode
}

function storeOf(nodes: ChatNode[]): NodeStore {
  const map = new Map(nodes.map(n => [n.key, n]))
  return { get: (key: string) => map.get(key) } as unknown as NodeStore
}

describe('placeOffersLast', () => {
  it('moves an offer that precedes a closing assistant step to after that step', () => {
    const t1 = turnLocation(1)
    const nodes = [
      node('u1', 'user', t1),
      node('offer', 'next-actions', t1),
      node('closing', 'assistant-step', stepLocation(1)),
    ]
    const result = placeOffersLast(['u1', 'offer', 'closing'], storeOf(nodes))
    expect(result).toEqual(['u1', 'closing', 'offer'])
  })

  it('places an offer before turn-tail at the end of the turn, after the closing step', () => {
    const t1 = turnLocation(1)
    const nodes = [
      node('u1', 'user', t1),
      node('offer', 'next-actions', t1),
      node('closing', 'assistant-step', stepLocation(1)),
      node('tail', 'turn-tail', t1),
    ]
    const result = placeOffersLast(['u1', 'offer', 'closing', 'tail'], storeOf(nodes))
    expect(result).toEqual(['u1', 'closing', 'offer', 'tail'])
    expect(result.indexOf('offer')).toBeLessThan(result.indexOf('tail'))
    expect(result.indexOf('offer')).toBeGreaterThan(result.indexOf('closing'))
  })

  it('keeps each turn offers inside that turn when there are two turns', () => {
    const t1 = turnLocation(1)
    const t2 = turnLocation(2)
    const nodes = [
      node('u1', 'user', t1),
      node('offer1', 'next-actions', t1),
      node('closing1', 'assistant-step', stepLocation(1)),
      node('tail1', 'turn-tail', t1),
      node('u2', 'user', t2),
      node('offer2', 'next-actions', t2),
      node('closing2', 'assistant-step', stepLocation(2)),
      node('tail2', 'turn-tail', t2),
    ]
    const order = ['u1', 'offer1', 'closing1', 'tail1', 'u2', 'offer2', 'closing2', 'tail2']
    const result = placeOffersLast(order, storeOf(nodes))
    expect(result).toEqual(['u1', 'closing1', 'offer1', 'tail1', 'u2', 'closing2', 'offer2', 'tail2'])
    const firstTurnEnd = result.indexOf('tail1')
    expect(result.indexOf('offer1')).toBeLessThan(firstTurnEnd)
    expect(result.indexOf('offer2')).toBeGreaterThan(result.indexOf('tail1'))
  })

  it('returns the identical array reference when no offer is present', () => {
    const t1 = turnLocation(1)
    const nodes = [
      node('u1', 'user', t1),
      node('closing', 'assistant-step', stepLocation(1)),
      node('tail', 'turn-tail', t1),
    ]
    const order = ['u1', 'closing', 'tail']
    const result = placeOffersLast(order, storeOf(nodes))
    expect(result).toBe(order)
  })

  it('places an offer in the last turn last when the turn has no tail', () => {
    const t1 = turnLocation(1)
    const t2 = turnLocation(2)
    const nodes = [
      node('u1', 'user', t1),
      node('closing1', 'assistant-step', stepLocation(1)),
      node('tail1', 'turn-tail', t1),
      node('u2', 'user', t2),
      node('offer2', 'next-actions', t2),
      node('closing2', 'assistant-step', stepLocation(2)),
    ]
    const result = placeOffersLast(['u1', 'closing1', 'tail1', 'u2', 'offer2', 'closing2'], storeOf(nodes))
    expect(result).toEqual(['u1', 'closing1', 'tail1', 'u2', 'closing2', 'offer2'])
    expect(result[result.length - 1]).toBe('offer2')
  })
})
