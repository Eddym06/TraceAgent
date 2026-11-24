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
    const result = deriveTurnSegments(nodes.map(n => n.key), store, true, false)

    expect(result.primaryByTurn.get(1)?.memberKeys).toEqual(['t1'])
    expect(result.pillAfterKey.get('t1')?.id).toBe('1:0')
    expect(result.pillAfterKey.has('t2')).toBe(false)
    expect(result.pillAfterKey.has('t3')).toBe(false)
    // The last pill hangs after the final narration step, below everything the model said.
    expect(result.pillAfterKey.get('a2')?.id).toBe('1:1')
    expect(result.pillAfterKey.get('a2')?.memberKeys).toEqual(['t2', 't3'])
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
    const result = deriveTurnSegments(nodes.map(n => n.key), store, true, true)

    expect(result.primaryByTurn.get(2)?.memberKeys).toEqual(['r1', 'r2'])
    expect(result.primaryByTurn.get(2)?.live).toBe(true)
    expect(result.pillAfterKey.get('r2')?.id).toBe('2:0')
  })

  it('has no live segment for an open Turn when the agent is not running', () => {
    const loc = turnLocation(3, false)
    const nodes: ChatNode[] = [
      {
        key: 'tp3',
        kind: 'turn-process',
        anchorSeq: 301,
        location: loc,
        data: {
          turn: 3, controlAnchorSeq: 301, processStartSeq: 301, answerAnchorSeq: null, answerStep: null,
          inlineReasoning: false, messageCount: 0, toolCallCount: 1, subagentCount: 0,
        },
      } as unknown as ChatNode,
      { key: 'r3', kind: 'tool-call', anchorSeq: 302, location: loc, data: { callId: 'c3', name: 'read', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
    ]
    const store = new Map(nodes.map(n => [n.key, n]))
    const idle = deriveTurnSegments(nodes.map(n => n.key), store, true, false)
    expect(idle.primaryByTurn.get(3)?.memberKeys).toEqual(['r3'])
    expect(idle.primaryByTurn.get(3)?.live).toBe(false)

    const running = deriveTurnSegments(nodes.map(n => n.key), store, true, true)
    expect(running.primaryByTurn.get(3)?.live).toBe(true)
  })

  it('anchors the last pill on the final narration step when narration follows the last tool member', () => {
    const loc = turnLocation(4, true)
    const nodes: ChatNode[] = [
      {
        key: 'tp4',
        kind: 'turn-process',
        anchorSeq: 401,
        location: loc,
        data: {
          turn: 4, controlAnchorSeq: 401, processStartSeq: 402, answerAnchorSeq: 405, answerStep: 2,
          inlineReasoning: false, messageCount: 1, toolCallCount: 1, subagentCount: 0,
        },
      } as unknown as ChatNode,
      { key: 't4', kind: 'tool-call', anchorSeq: 402, location: loc, data: { callId: 'c4', name: 'read', argsRaw: '{}', status: 'settled' } } as unknown as ChatNode,
      { key: 'a4', kind: 'assistant-step', anchorSeq: 404, location: loc, data: { step: 2, blocks: [{ kind: 'text', text: 'Closing remark' }] } } as unknown as ChatNode,
    ]
    const store = new Map(nodes.map(n => [n.key, n]))
    const result = deriveTurnSegments(nodes.map(n => n.key), store, true, false)

    expect(result.pillAfterKey.has('t4')).toBe(false)
    expect(result.pillAfterKey.get('a4')?.memberKeys).toEqual(['t4'])
    expect(result.pillAfterKey.get('a4')?.id).toBe('4:0')
  })

  it('keeps an open Turn live while a question to the user is pending, but not for a pending next-actions offer', () => {
    const buildTurn = (toolName: string) => {
      const loc = turnLocation(5, false)
      const nodes: ChatNode[] = [
        {
          key: 'tp5',
          kind: 'turn-process',
          anchorSeq: 501,
          location: loc,
          data: {
            turn: 5, controlAnchorSeq: 501, processStartSeq: 501, answerAnchorSeq: null, answerStep: null,
            inlineReasoning: false, messageCount: 0, toolCallCount: 1, subagentCount: 0,
          },
        } as unknown as ChatNode,
        { key: 'q5', kind: 'tool-call', anchorSeq: 502, location: loc, data: { root: { kind: 'tool-call', name: toolName, argsRaw: '{}' } } } as unknown as ChatNode,
      ]
      return { keys: nodes.map(n => n.key), store: new Map(nodes.map(n => [n.key, n])) }
    }

    const asking = buildTurn('ask_user_question')
    const askResult = deriveTurnSegments(asking.keys, asking.store, true, false)
    expect(askResult.primaryByTurn.get(5)?.memberKeys).toEqual(['q5'])
    expect(askResult.primaryByTurn.get(5)?.live).toBe(true)

    const offering = buildTurn('propose_next_actions')
    const offerResult = deriveTurnSegments(offering.keys, offering.store, true, false)
    expect(offerResult.primaryByTurn.get(5)?.memberKeys).toEqual(['q5'])
    expect(offerResult.primaryByTurn.get(5)?.live).toBe(false)
  })
})
