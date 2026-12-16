import { describe, expect, it, vi } from 'vitest'
import { browserStorage, collectEdits, revertThroughJournal, ReviewDecisionStore, type DecisionStorage } from '../src/client/chat/review-edits.ts'

function toolNode(root: unknown, kind = 'tool-call') {
  return { key: 'k', kind, data: { root } }
}

function settled(fileDeltas: unknown, extra: Record<string, unknown> = {}) {
  return toolNode({ kind: 'tool-result', isError: false, meta: { fileDeltas }, ...extra })
}

describe('collectEdits', () => {
  it('totals deltas per path across calls in first-touched order', () => {
    expect(collectEdits([
      settled([{ path: '/w/a.ts', linesAdded: 3, linesRemoved: 1 }]),
      settled([{ path: '/w/b.ts', linesAdded: 5, linesRemoved: 0 }, { path: '/w/a.ts', linesAdded: 2, linesRemoved: 2 }]),
    ])).toEqual([
      { path: '/w/a.ts', linesAdded: 5, linesRemoved: 3 },
      { path: '/w/b.ts', linesAdded: 5, linesRemoved: 0 },
    ])
  })

  it('skips non-tool nodes, running or failed calls, and malformed rows', () => {
    expect(collectEdits([
      settled([{ path: 'x', linesAdded: 1 }], {}) && { key: 'm', kind: 'assistant-step', data: {} },
      toolNode({ name: 'edit', argsRaw: '{}' }),
      settled([{ path: 'failed.ts', linesAdded: 9 }], { isError: true }),
      settled('not-an-array'),
      toolNode({ kind: 'tool-result', isError: false }),
      toolNode(undefined),
      settled([null, { path: '' }, { linesAdded: 4 }, { path: 'odd.ts', linesAdded: 'x', linesRemoved: 'y' }]),
    ])).toEqual([{ path: 'odd.ts', linesAdded: 0, linesRemoved: 0 }])
  })
})

describe('collectEdits hunks', () => {
  const result = (meta: Record<string, unknown>) => toolNode({ kind: 'tool-result', isError: false, meta })

  it('attaches the applied hunks of each path and accumulates them across calls', () => {
    const [edit] = collectEdits([
      result({ fileDeltas: [{ path: 'a', linesAdded: 1, linesRemoved: 1 }], diffs: [{ path: 'a', oldText: 'x', newText: 'y' }, { path: 'other', oldText: null, newText: 'z' }] }),
      result({ fileDeltas: [{ path: 'a', linesAdded: 1, linesRemoved: 0 }], diffs: [{ path: 'a', oldText: null, newText: 'w' }] }),
    ])
    expect(edit!.hunks).toEqual([
      { path: 'a', oldText: 'x', newText: 'y' },
      { path: 'a', oldText: null, newText: 'w' },
    ])
  })

  it('omits hunks when the result has none or only malformed ones', () => {
    expect(collectEdits([result({ fileDeltas: [{ path: 'a' }] })])[0]).not.toHaveProperty('hunks')
    expect(collectEdits([result({ fileDeltas: [{ path: 'a' }], diffs: 'nope' })])[0]).not.toHaveProperty('hunks')
    expect(collectEdits([result({
      fileDeltas: [{ path: 'a' }],
      diffs: [null, { path: 'a', newText: 3 }, { path: 'a', oldText: 5, newText: 'x' }, { path: 'b', oldText: null, newText: 'x' }],
    })])[0]).not.toHaveProperty('hunks')
  })
})

function memoryStorage(initial?: string): DecisionStorage & { value: string | null } {
  const box = { value: initial ?? null }
  return Object.assign(box, {
    getItem: () => box.value,
    setItem: (_key: string, value: string) => { box.value = value },
  })
}

describe('ReviewDecisionStore', () => {
  it('records kept and reverted files per turn, notifies, and keeps snapshots stable until a change', () => {
    const store = new ReviewDecisionStore('k')
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    const empty = store.snapshot(1)
    expect(store.snapshot(1)).toBe(empty)
    store.keep(1, ['a'])
    store.markReverted(1, ['b'])
    store.keep(1, [])
    expect(listener).toHaveBeenCalledTimes(2)
    expect([...store.snapshot(1).kept]).toEqual(['a'])
    expect([...store.snapshot(1).reverted]).toEqual(['b'])
    expect(store.snapshot(2)).toBe(empty)
    unsubscribe()
    store.keep(2, ['c'])
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('persists decisions and restores them in a new store', () => {
    const storage = memoryStorage()
    const first = new ReviewDecisionStore('s', storage)
    first.keep(3, ['a'])
    first.markReverted(3, ['b'])
    const second = new ReviewDecisionStore('s', storage)
    expect([...second.snapshot(3).kept]).toEqual(['a'])
    expect([...second.snapshot(3).reverted]).toEqual(['b'])
  })

  it('ignores corrupt or unexpected stored data and survives a failing storage', () => {
    for (const bad of ['{not json', '{}', '[["x",[],[]],[1,"no",[]],[2,[],["ok",3]]]']) {
      const store = new ReviewDecisionStore('s', memoryStorage(bad))
      expect([...store.snapshot(1).kept]).toEqual([])
    }
    const partial = new ReviewDecisionStore('s', memoryStorage('[[2,["k",7],["ok",3]]]'))
    expect([...partial.snapshot(2).kept]).toEqual(['k'])
    expect([...partial.snapshot(2).reverted]).toEqual(['ok'])
    const failing: DecisionStorage = { getItem: () => null, setItem: () => { throw new Error('quota') } }
    const store = new ReviewDecisionStore('s', failing)
    expect(() => { store.keep(1, ['a']) }).not.toThrow()
    expect([...store.snapshot(1).kept]).toEqual(['a'])
  })
})

describe('browserStorage', () => {
  it('returns the global storage, or undefined when the accessor throws or none exists', () => {
    const stub = { getItem: () => null, setItem: () => {} }
    vi.stubGlobal('localStorage', stub)
    expect(browserStorage()).toBe(stub)
    vi.unstubAllGlobals()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('blocked') } })
    expect(browserStorage()).toBeUndefined()
    if (original === undefined) Reflect.deleteProperty(globalThis, 'localStorage')
    else Object.defineProperty(globalThis, 'localStorage', original)
  })
})

describe('revertThroughJournal', () => {
  const report = (applied: string[]) => ({
    applied: applied.map(path => ({ path, action: 'restored' as const })), conflicts: [], skipped: 0,
  })

  it('restores only the requested files of an in-place Turn, matching recorded paths to journal paths', async () => {
    const undo = vi.fn()
      .mockResolvedValueOnce(report(['src/a.ts', 'src/b.ts']))
      .mockResolvedValueOnce(report(['src/a.ts']))
    const outcome = await revertThroughJournal(undo, 's', 4, ['C:\\work\\src\\a.ts'])

    expect(undo).toHaveBeenLastCalledWith({ sessionId: 's', fromTurn: 4, paths: ['src/a.ts'], partial: true })
    expect(outcome).toEqual({ reverted: ['C:\\work\\src\\a.ts'], failed: [] })
  })

  it('reports files the journal does not hold or the Host refuses as unavailable', async () => {
    const empty = vi.fn().mockResolvedValue(report([]))
    const refused = vi.fn().mockRejectedValue(new Error('no journal'))
    const unavailable = { reverted: [], failed: [{ path: 'a.ts', reason: 'unavailable' }] }

    expect(await revertThroughJournal(empty, 's', 1, ['a.ts'])).toEqual(unavailable)
    expect(await revertThroughJournal(refused, 's', 1, ['a.ts'])).toEqual(unavailable)
    expect(empty).toHaveBeenCalledOnce()
  })

  it('sends a turn with unrecorded changes to the undo dialog instead of reverting it', async () => {
    const review = { reverted: [], failed: [{ path: 'src/a.ts', reason: 'review' }] }
    const untracked = vi.fn().mockResolvedValue({ ...report(['src/a.ts']), untracked: ['bash'] })
    const gap = vi.fn().mockResolvedValue({ ...report(['src/a.ts']), coverage: ['external-change-detected'] })

    expect(await revertThroughJournal(untracked, 's', 2, ['src/a.ts'])).toEqual(review)
    expect(await revertThroughJournal(gap, 's', 2, ['src/a.ts'])).toEqual(review)
    // Only the dry run ran; nothing was written.
    expect(untracked).toHaveBeenCalledOnce()
    expect(gap).toHaveBeenCalledOnce()
  })
})
