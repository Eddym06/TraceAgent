// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ConversationSlotProps } from '../src/client/contract/slots.ts'
import { AwayDigestCard } from '../src/client/skeleton/AwayDigestCard.tsx'
import {
  buildAwayDigest, createAwayDigestCoordinator, useAwaySince, type AwayDigest,
} from '../src/client/skeleton/away-digest.ts'

afterEach(cleanup)

type ListState = Parameters<typeof buildAwayDigest>[0]

function list(rows: Record<string, { updatedAt: number; running?: boolean; blank?: boolean; title?: string }>): ListState {
  const byId = Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, {
    sessionId: id, updatedAt: row.updatedAt, running: row.running ?? false, blank: row.blank ?? false, displayTitle: row.title ?? id,
  }]))
  return { ids: Object.keys(rows), byId } as unknown as ListState
}

describe('buildAwayDigest', () => {
  it('counts Sessions that finished after the user left, newest first, and Sessions still running', () => {
    const digest = buildAwayDigest(list({
      old: { updatedAt: 50 }, a: { updatedAt: 200, title: 'A' }, b: { updatedAt: 300, title: 'B' },
      busy: { updatedAt: 10, running: true },
    }), 100)
    expect(digest).toEqual({ finished: [{ id: 'b', title: 'B' }, { id: 'a', title: 'A' }], finishedCount: 2, running: 1 })
  })

  it('ignores blank Sessions and returns nothing when nothing changed or runs', () => {
    expect(buildAwayDigest(list({ draft: { updatedAt: 500, blank: true }, old: { updatedAt: 50 } }), 100)).toBeUndefined()
  })

  it('lists three Sessions but counts them all', () => {
    const rows = Object.fromEntries([1, 2, 3, 4, 5].map(n => [`s${n}`, { updatedAt: 100 + n }]))
    const digest = buildAwayDigest(list(rows), 100)
    expect(digest?.finished).toHaveLength(3)
    expect(digest?.finishedCount).toBe(5)
  })

  it('omits the open Session when excludeSessionId is provided', () => {
    const digest = buildAwayDigest(list({
      open: { updatedAt: 300, title: 'Open' },
      other: { updatedAt: 200, title: 'Other' },
      runningOpen: { updatedAt: 10, running: true },
    }), 100, 'open')
    expect(digest).toEqual({
      finished: [{ id: 'other', title: 'Other' }],
      finishedCount: 1,
      running: 1,
    })
    expect(buildAwayDigest(list({ open: { updatedAt: 300, title: 'Open' } }), 100, 'open')).toBeUndefined()
  })
})

describe('createAwayDigestCoordinator', () => {
  const S1 = 's1' as SessionId
  const S2 = 's2' as SessionId

  it('tracks active Session digest ownership without clobbering a newer Session and increments dismissSeq', () => {
    const coordinator = createAwayDigestCoordinator()
    expect(coordinator.state.getSnapshot()).toEqual({ activeSessionId: undefined, dismissSeq: 0 })

    coordinator.setSessionDigestActive(S1, true)
    expect(coordinator.state.getSnapshot().activeSessionId).toBe(S1)

    coordinator.setSessionDigestActive(S2, true)
    coordinator.setSessionDigestActive(S1, false)
    expect(coordinator.state.getSnapshot().activeSessionId).toBe(S2)

    coordinator.setSessionDigestActive(S2, false)
    expect(coordinator.state.getSnapshot().activeSessionId).toBeUndefined()

    coordinator.setSessionDigestActive(S1, true)
    coordinator.dismiss()
    expect(coordinator.state.getSnapshot()).toEqual({ activeSessionId: undefined, dismissSeq: 1 })
  })
})

describe('useAwaySince', () => {
  function setVisibility(state: 'hidden' | 'visible'): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  it('reports the departure time only after a long enough absence and can be dismissed', () => {
    let clock = 1_000
    const { result } = renderHook(() => useAwaySince(300_000, () => clock))
    act(() => { setVisibility('hidden') })
    clock += 60_000
    act(() => { setVisibility('visible') })
    expect(result.current.awaySince).toBeUndefined()

    act(() => { setVisibility('hidden') })
    const left = clock
    clock += 400_000
    act(() => { setVisibility('visible') })
    expect(result.current.awaySince).toBe(left)
    act(() => { result.current.dismiss() })
    expect(result.current.awaySince).toBeUndefined()
  })
})

describe('AwayDigestCard', () => {
  const t = ((key: string, params?: { count?: number }) => `${key}${params?.count === undefined ? '' : `:${params.count}`}`) as unknown as ConversationSlotProps['t']
  const digest: AwayDigest = { finished: [{ id: 's1', title: 'Fix login' }], finishedCount: 1, running: 2 }

  it('summarizes the counts, opens a finished Session and dismisses', () => {
    const openSession = vi.fn()
    const onDismiss = vi.fn()
    const view = render(<AwayDigestCard digest={digest} openSession={openSession} onDismiss={onDismiss} t={t} />)
    expect(view.getByRole('status').textContent).toContain('digest.finished.one:1')
    expect(view.getByRole('status').textContent).toContain('digest.running.other:2')
    fireEvent.click(view.getByText('Fix login'))
    expect(openSession).toHaveBeenCalledWith('s1')
    fireEvent.click(view.getByText('digest.dismiss'))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
