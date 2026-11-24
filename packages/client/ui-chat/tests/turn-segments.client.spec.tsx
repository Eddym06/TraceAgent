// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'
import { deriveTurnSegments } from '../src/client/chat/turn-segments.ts'

function turnLocation(turn: number, closed: boolean) {
  return {
    kind: 'turn' as const,
    turn: {
      turn,
      status: closed ? 'closed' as const : 'open' as const,
      start: { seq: turn * 100, time: 1000 },
      end: closed ? { seq: turn * 100 + 99, time: 2000 } : undefined,
      steps: [],
      data: { get: () => undefined, subscribe: () => () => {} },
    },
  }
}

describe('deriveTurnSegments', () => {
  it('splits tool-call segments around intermediate agent narration and hangs each pill after its last step', () => {
    const loc = turnLocation(1, true)
    const nodes: ChatNode[] = [
      { key: 'u1', kind: 'user', anchorSeq: 1, location: loc, data: { content: 'hi' } } as unknown as ChatNode,
      {
        key: 'tp1',
        kind: 'turn-process',
        anchorSeq: 2,
        location: loc,
        data: {
          turn: 1,
          controlAnchorSeq: 2,
          processStartSeq: 3,
          answerAnchorSeq: 10,
          answerStep: 3,
          inlineReasoning: false,
          messageCount: 2,
          toolCallCount: 2,
          subagentCount: 0,
        },
      } as unknown as ChatNode,
      { key: 't1', kind: 'tool-call', anchorSeq: 3, location: loc, data: { callId: 'c1', name: 'read', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
      { key: 'a1', kind: 'assistant-step', anchorSeq: 4, location: loc, data: { step: 1, blocks: [{ kind: 'text', text: 'First comment' }] } } as unknown as ChatNode,
      { key: 't2', kind: 'tool-call', anchorSeq: 5, location: loc, data: { callId: 'c2', name: 'bash', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
      { key: 't3', kind: 'tool-call', anchorSeq: 6, location: loc, data: { callId: 'c3', name: 'edit', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
      { key: 'a2', kind: 'assistant-step', anchorSeq: 10, location: loc, data: { step: 3, blocks: [{ kind: 'text', text: 'Final answer' }] } } as unknown as ChatNode,
    ]
    const store = new Map(nodes.map(n => [n.key, n]))
    const result = deriveTurnSegments(nodes.map(n => n.key), store, true)

    expect(result.primaryByTurn.get(1)?.memberKeys).toEqual(['t1'])
    expect(result.pillAfterKey.get('t1')?.id).toBe('1:0')
    expect(result.pillAfterKey.has('t2')).toBe(false)
    expect(result.pillAfterKey.get('t3')?.id).toBe('1:1')
    expect(result.pillAfterKey.get('t3')?.memberKeys).toEqual(['t2', 't3'])
    expect(result.byMemberKey.get('t2')?.indexInSegment).toBe(0)
    expect(result.byMemberKey.get('t3')?.indexInSegment).toBe(1)
  })

  it('still folds the loaded steps of a running Turn whose start is not in the loaded history', () => {
    const open = { ...turnLocation(2, false) }
    const loc = { ...open, turn: { ...open.turn, start: undefined } }
    const nodes: ChatNode[] = [
      {
        key: 'tp2',
        kind: 'turn-process',
        anchorSeq: 150,
        location: loc,
        data: {
          turn: 2, controlAnchorSeq: 150, processStartSeq: 150, answerAnchorSeq: null, answerStep: null,
          inlineReasoning: false, messageCount: 0, toolCallCount: 2, subagentCount: 0,
        },
      } as unknown as ChatNode,
      { key: 'r1', kind: 'tool-call', anchorSeq: 151, location: loc, data: { callId: 'c1', name: 'read', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
      { key: 'r2', kind: 'tool-call', anchorSeq: 152, location: loc, data: { callId: 'c2', name: 'edit', argsRaw: '{}', status: 'running' } } as unknown as ChatNode,
    ]
    const store = new Map(nodes.map(n => [n.key, n]))
    const result = deriveTurnSegments(nodes.map(n => n.key), store, true)

    expect(result.primaryByTurn.get(2)?.memberKeys).toEqual(['r1', 'r2'])
    expect(result.primaryByTurn.get(2)?.live).toBe(true)
    expect(result.pillAfterKey.get('r2')?.id).toBe('2:0')
  })
})
