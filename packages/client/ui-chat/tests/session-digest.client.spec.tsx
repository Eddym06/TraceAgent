// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { ChatConversationViewNode, TurnTailChatData } from '../src/client/contract/chat-nodes.ts'
import type { ChatSnapshot } from '../src/client/contract/snapshot.ts'
import { en, es } from '../src/client/locale.ts'
import {
  buildSessionDigest, SESSION_AWAY_THRESHOLD_MS, useSessionAwaySince,
} from '../src/client/chat/session-digest.ts'
import { SessionDigestCard } from '../src/client/chat/SessionDigestCard.tsx'

afterEach(cleanup)

const translate = makeTranslate(en)
const translateEs = makeTranslate(es)

function makeTurnLocation(turn: number, status: 'open' | 'closed', endTime?: number) {
  return {
    turn,
    status,
    start: { type: 'turn/start', seq: turn * 10, time: (endTime ?? 10_000) - 1000, data: { turn } },
    end: endTime === undefined ? undefined : { type: 'turn/end', seq: turn * 10 + 9, time: endTime, data: { turn } },
    steps: [],
    data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
  } as never
}

function makeEditNode(
  key: string, turn: number, path: string, linesAdded: number, linesRemoved: number, isError = false,
): ChatConversationViewNode {
  return {
    key,
    id: key,
    kind: 'tool-call',
    target: 'chat',
    anchorSeq: turn * 10 + 2,
    location: { kind: 'turn', turn: makeTurnLocation(turn, 'closed', 100_000) },
    visibility: 'visible',
    data: {
      root: {
        kind: 'tool-result',
        name: 'edit',
        argsRaw: JSON.stringify({ path }),
        isError,
        meta: { fileDeltas: [{ path, linesAdded, linesRemoved }] },
        content: isError ? [{ kind: 'text', text: 'failed to apply patch' }] : [],
      },
    },
  } as never
}

function makeBashNode(key: string, turn: number, command: string, isError = false): ChatConversationViewNode {
  return {
    key,
    id: key,
    kind: 'tool-call',
    target: 'chat',
    anchorSeq: turn * 10 + 3,
    location: { kind: 'turn', turn: makeTurnLocation(turn, 'closed', 100_000) },
    visibility: 'visible',
    data: {
      root: {
        kind: 'tool-result',
        name: 'bash',
        argsRaw: JSON.stringify({ command }),
        isError,
        content: isError ? [{ kind: 'text', text: 'exit 1' }] : [],
      },
    },
  } as never
}

function makeTailNode(key: string, turn: number, tokenUsage?: TurnTailChatData['tokenUsage']): ChatConversationViewNode {
  return {
    key,
    id: key,
    kind: 'turn-tail',
    target: 'chat',
    anchorSeq: turn * 10 + 8,
    location: { kind: 'turn', turn: makeTurnLocation(turn, 'closed', 100_000) },
    visibility: 'visible',
    data: {
      turn,
      seq: turn * 10 + 8,
      time: 100_000,
      closing: null,
      branchUnavailable: false,
      ...(tokenUsage === undefined ? {} : { tokenUsage }),
    } satisfies TurnTailChatData,
  } as never
}

function makeTurnErrorNode(key: string, turn: number): ChatConversationViewNode {
  return {
    key,
    id: key,
    kind: 'turn-error',
    target: 'chat',
    anchorSeq: turn * 10 + 7,
    location: { kind: 'turn', turn: makeTurnLocation(turn, 'closed', 100_000) },
    visibility: 'visible',
    data: { kind: 'turn-error', seq: turn * 10 + 7, time: 100_000, turn, step: 0, message: 'Request failed' },
  } as never
}

function makeSnapshot(
  turns: Array<{ turn: number; status: 'open' | 'closed'; endTime?: number; nodes: ChatConversationViewNode[] }>,
): Pick<ChatSnapshot, 'timeline' | 'locations' | 'nodes'> {
  const byKey = new Map<string, ChatConversationViewNode>()
  const byTurn = new Map<number, string[]>()
  const turnMap = new Map<number, ReturnType<typeof makeTurnLocation>>()
  const turnOrder: number[] = []
  for (const entry of turns) {
    turnOrder.push(entry.turn)
    turnMap.set(entry.turn, makeTurnLocation(entry.turn, entry.status, entry.endTime))
    const keys: string[] = []
    for (const node of entry.nodes) {
      byKey.set(node.key, node)
      keys.push(node.key)
    }
    byTurn.set(entry.turn, keys)
  }
  return {
    timeline: { turnOrder, turns: turnMap },
    locations: {
      getTurn: turn => byTurn.get(turn) ?? [],
      getStep: () => [],
    },
    nodes: {
      get: key => byKey.get(key),
      source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }),
      processSource: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }),
      values: () => [...byKey.values()],
    },
  }
}

describe('buildSessionDigest', () => {
  it('returns undefined when no Turn finished after awaySince', () => {
    const snapshot = makeSnapshot([
      { turn: 1, status: 'closed', endTime: 50_000, nodes: [makeEditNode('e1', 1, 'a.ts', 5, 1)] },
      { turn: 2, status: 'open', nodes: [makeEditNode('e2', 2, 'b.ts', 3, 0)] },
    ])
    expect(buildSessionDigest(snapshot, 50_000, {})).toBeUndefined()
  })

  it('aggregates finished turns, distinct file changes, line deltas, verification, failures, and cost', () => {
    const pricing = {
      'deepseek/chat': { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: 0.1 },
    }
    const usage = {
      uncachedInputTokens: 500_000,
      cacheReadTokens: 1_000_000,
      outputTokens: 250_000,
      totalTokens: 1_750_000,
      routes: [{ provider: 'deepseek', model: 'chat' }],
    }
    const snapshot = makeSnapshot([
      { turn: 1, status: 'closed', endTime: 40_000, nodes: [makeEditNode('old', 1, 'old.ts', 99, 99)] },
      {
        turn: 2,
        status: 'closed',
        endTime: 60_000,
        nodes: [
          makeEditNode('e1', 2, 'src/a.ts', 10, 4),
          makeEditNode('e2', 2, 'src/a.ts', 5, 2),
          makeBashNode('b1', 2, 'pnpm test', true),
          makeTailNode('t2', 2, usage),
        ],
      },
      {
        turn: 3,
        status: 'closed',
        endTime: 80_000,
        nodes: [
          makeEditNode('e3', 3, 'src/b.ts', 3, 1),
          makeBashNode('b2', 3, 'vitest run', false),
          makeTurnErrorNode('err3', 3),
          makeTailNode('t3', 3, usage),
        ],
      },
    ])

    const digest = buildSessionDigest(snapshot, 50_000, pricing)
    expect(digest).toEqual({
      finishedTurns: [2, 3],
      filesChanged: 2,
      linesAdded: 18,
      linesRemoved: 7,
      verification: 'passed',
      failures: 2,
      costUsd: 2.2,
    })
  })

  it('reports unverified if a later finished Turn edits files without running checks, and omits cost without complete pricing', () => {
    const snapshot = makeSnapshot([
      {
        turn: 1,
        status: 'closed',
        endTime: 60_000,
        nodes: [
          makeBashNode('b1', 1, 'pnpm test', false),
          makeTailNode('t1', 1, {
            uncachedInputTokens: 1000,
            outputTokens: 500,
            totalTokens: 1500,
            routes: [{ provider: 'deepseek', model: 'chat' }],
          }),
        ],
      },
      {
        turn: 2,
        status: 'closed',
        endTime: 70_000,
        nodes: [makeEditNode('e2', 2, 'src/c.ts', 4, 0)],
      },
    ])

    const digest = buildSessionDigest(snapshot, 50_000, {})
    expect(digest).toEqual({
      finishedTurns: [1, 2],
      filesChanged: 1,
      linesAdded: 4,
      linesRemoved: 0,
      verification: 'unverified',
      failures: 0,
    })
  })
})

describe('useSessionAwaySince', () => {
  it('captures the hidden timestamp after 5 minutes and clears on dismiss', () => {
    let clock = 1000
    let state: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })

    const { result } = renderHook(() => useSessionAwaySince(SESSION_AWAY_THRESHOLD_MS, () => clock))
    expect(result.current.awaySince).toBeUndefined()

    act(() => {
      state = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    act(() => {
      clock += SESSION_AWAY_THRESHOLD_MS - 1
      state = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current.awaySince).toBeUndefined()

    act(() => {
      clock = 500_000
      state = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    act(() => {
      clock += SESSION_AWAY_THRESHOLD_MS
      state = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current.awaySince).toBe(500_000)

    act(() => { result.current.dismiss() })
    expect(result.current.awaySince).toBeUndefined()
  })
})

describe('SessionDigestCard', () => {
  it('renders turns, changes, verification, failures, and cost, and handles jump and dismiss', () => {
    const onJumpToTurn = vi.fn()
    const onDismiss = vi.fn()
    render(
      <SessionDigestCard
        digest={{
          finishedTurns: [2, 3],
          filesChanged: 2,
          linesAdded: 18,
          linesRemoved: 7,
          verification: 'failed',
          failures: 1,
          costUsd: 0.42,
        }}
        onJumpToTurn={onJumpToTurn}
        onDismiss={onDismiss}
        t={translate}
      />,
    )

    const card = screen.getByRole('status', { name: 'In this session while you were away' })
    expect(card.textContent).toContain('2 turns finished')
    expect(card.textContent).toContain('2 files changed (+18 −7)')
    expect(card.textContent).toContain('check failed ✗')
    expect(card.textContent).toContain('1 failure')
    expect(card.textContent).toContain('Estimated cost 0.42 USD')

    fireEvent.click(screen.getByRole('button', { name: 'Turn 3' }))
    expect(onJumpToTurn).toHaveBeenCalledWith(3)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  it('renders Spanish copy and unverified state cleanly', () => {
    render(
      <SessionDigestCard
        digest={{
          finishedTurns: [4],
          filesChanged: 1,
          linesAdded: 3,
          linesRemoved: 0,
          verification: 'unverified',
          failures: 0,
        }}
        onDismiss={() => {}}
        t={translateEs}
      />,
    )

    const card = screen.getByRole('status', { name: 'En esta sesión mientras no estabas' })
    expect(card.textContent).toContain('1 turno terminó')
    expect(card.textContent).toContain('1 archivo cambiado (+3 −0)')
    expect(card.textContent).toContain('sin verificar')
  })
})
