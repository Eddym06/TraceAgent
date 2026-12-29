// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { EditedFilesDock, type EditedFilesDockProps, type RevertOutcome } from '../src/client/chat/EditedFilesDock.tsx'
import { ReviewDecisionStore } from '../src/client/chat/review-edits.ts'
import type { UndoReport, UndoRequest } from '../src/client/contract/undo.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.presentation
})

function toolNode(
  key: string,
  rows: { path: string; linesAdded: number; linesRemoved: number }[],
  diffs?: { path: string; oldText: string | null; newText: string }[],
) {
  return {
    key,
    kind: 'tool-call',
    data: { root: { kind: 'tool-result', isError: false, meta: { fileDeltas: rows, ...diffs === undefined ? {} : { diffs } } } },
  }
}

interface Options {
  running?: boolean
  ended?: boolean
  pending?: boolean
  turns?: number[]
  /** Facts of the latest turn when it was copied from another Session. */
  inherited?: { rewindable: boolean; nonRewindableReasons?: string[]; checkpointManifestId?: string }
  nodes?: ReturnType<typeof toolNode>[]
  revert?: (turn: number, paths: readonly string[]) => Promise<RevertOutcome>
}

function mount(options: Options = {}) {
  const nodes = options.nodes ?? [
    toolNode('k1', [{ path: '/w/src/a.ts', linesAdded: 3, linesRemoved: 1 }]),
    toolNode('k2', [{ path: '/w/b.ts', linesAdded: 10, linesRemoved: 0 }]),
  ]
  const byKey = new Map(nodes.map(node => [node.key, node]))
  const keys = nodes.map(node => node.key)
  const snapshot = {
    timeline: {
      turnOrder: options.turns ?? [1],
      turns: new Map(options.inherited === undefined
        ? []
        : [[1, { inherited: true, start: { type: 'turn/start', data: { turn: 1, ...options.inherited } } }]]),
    },
    legacy: { turnEnds: new Map((options.ended ?? true) ? [[1, 0]] : []) },
    locations: { getTurn: () => keys },
    nodes: {
      source: () => ({ subscribe: () => () => {} }),
      get: (key: string) => byKey.get(key),
    },
  }
  const decisions = new ReviewDecisionStore('test')
  const undoTurns = vi.fn(async (request: UndoRequest): Promise<UndoReport> => ({
    applied: (request.paths ?? ['src/a.ts', 'b.ts']).map(path => ({ path, action: 'restored' as const })),
    conflicts: [],
    skipped: 0,
    untracked: ['bash'],
  }))
  const succeed = async (_turn: number, paths: readonly string[]): Promise<RevertOutcome> => ({ reverted: paths, failed: [] })
  const revert = vi.fn(options.revert ?? succeed)
  const props = {
    useChat: (selector: (value: typeof snapshot) => unknown) => selector(snapshot),
    useSession: (selector: (value: { running: boolean }) => unknown) => selector({ running: options.running ?? false }),
    useSessionPendingInteraction: (selector: (value: Map<string, unknown>) => unknown) =>
      selector(new Map(options.pending === true ? [['s1', {}]] : [])),
    sessionId: 's1',
    decisions,
    revert,
    undoTurns,
    t,
  } as unknown as EditedFilesDockProps
  return { ...render(<EditedFilesDock {...props} />), decisions, revert, undoTurns }
}

describe('EditedFilesDock', () => {
  it('opens the turn undo dialog when the turn has unrecorded changes, and counts its restored files as undone', async () => {
    const view = mount({ revert: async () => ({ reverted: [], failed: [], plan: true }) })
    const bar = view.container.querySelector('[data-edited-files]') as HTMLElement
    fireEvent.click(within(bar).getByRole('button', { name: 'Undo' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Undo changes' })).getByRole('button', { name: 'Undo all' }))
    const plan = await waitFor(() => {
      const dialog = view.container.querySelector<HTMLElement>('[data-undo-state]')
      expect(dialog?.dataset.view).toBe('plan')
      return dialog!
    })
    expect(view.undoTurns).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect([...view.decisions.snapshot(1).reverted]).toEqual([])

    fireEvent.click(within(plan).getAllByRole('button', { name: /^Undo/ }).at(-1)!)
    await waitFor(() => { expect([...view.decisions.snapshot(1).reverted].sort()).toEqual(['/w/b.ts', '/w/src/a.ts']) })
    fireEvent.click(within(plan).getAllByRole('button', { name: /Close|Done/ }).at(-1)!)
    expect(view.container.querySelector('[data-undo-state]')).toBeNull()
  })

  it('summarizes pending edits with totals and Keep dismisses them for the turn', () => {
    const view = mount()
    const bar = view.container.querySelector('[data-edited-files]')!
    expect(bar.textContent).toContain('2 files edited')
    expect(bar.textContent).toContain('+13')
    expect(bar.textContent).toContain('−1')
    fireEvent.click(within(bar as HTMLElement).getByRole('button', { name: 'Keep' }))
    expect(view.container.querySelector('[data-edited-files]')).toBeNull()
    expect([...view.decisions.snapshot(1).kept].sort()).toEqual(['/w/b.ts', '/w/src/a.ts'])
  })

  it('stays hidden while the session runs, before the turn ends, without a turn, and without edits', () => {
    expect(mount({ running: true }).container.querySelector('[data-edited-files]')).toBeNull()
    cleanup()
    expect(mount({ ended: false }).container.querySelector('[data-edited-files]')).toBeNull()
    cleanup()
    expect(mount({ turns: [] }).container.querySelector('[data-edited-files]')).toBeNull()
    cleanup()
    expect(mount({ nodes: [] }).container.querySelector('[data-edited-files]')).toBeNull()
  })

  it('offers nothing for an in-place turn copied from another session, and still offers what a checkpoint restores', () => {
    const inPlace = mount({ inherited: { rewindable: false, nonRewindableReasons: ['isolation-disabled'] } })
    expect(inPlace.container.querySelector('[data-edited-files]')).toBeNull()
    cleanup()
    const isolated = mount({ inherited: { rewindable: true, checkpointManifestId: 'm' } })
    expect(isolated.container.querySelector('[data-edited-files]')).not.toBeNull()
  })

  it('lists files in a dropdown with per-file Keep, and Undo asks first in an island with that file only', async () => {
    const view = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Show edited files' }))
    const rows = view.container.querySelectorAll('li')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('a.ts')
    fireEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name: 'Keep' }))
    expect(view.container.querySelectorAll('li')).toHaveLength(1)
    fireEvent.click(within(view.container.querySelector('li') as HTMLElement).getByRole('button', { name: 'Undo' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo changes' })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1)
    expect(within(dialog).queryByRole('button', { name: 'Undo all' })).toBeNull()
    expect(view.revert).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.revert).not.toHaveBeenCalled()
  })

  it('undoes one file at a time from the island and marks it restored', async () => {
    const view = mount()
    const bar = view.container.querySelector('[data-edited-files]') as HTMLElement
    fireEvent.click(within(bar).getByRole('button', { name: 'Undo' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo changes' })
    const rows = within(dialog).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Undo' }))
    await waitFor(() => { expect(within(rows[0]!).getByText('Restored')).toBeTruthy() })
    expect(view.revert).toHaveBeenCalledWith(1, ['/w/src/a.ts'])
    expect(within(dialog).queryByRole('button', { name: 'Undo all' })).not.toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo all' }))
    await waitFor(() => { expect(view.revert).toHaveBeenLastCalledWith(1, ['/w/b.ts']) })
    await waitFor(() => { expect(within(rows[1]!).getByText('Restored')).toBeTruthy() })
    expect(within(dialog).getByRole('button', { name: 'Undo all' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => { expect(view.container.querySelector('[data-edited-files]')).toBeNull() })
  })

  it('shows the cause under a file that could not be restored and keeps it pending', async () => {
    const failing = async (_turn: number, paths: readonly string[]): Promise<RevertOutcome> => ({
      reverted: [], failed: [{ path: paths[0]!, reason: paths[0] === '/w/b.ts' ? 'unavailable' : 'failed' }],
    })
    const view = mount({ revert: failing })
    fireEvent.click(within(view.container.querySelector('[data-edited-files]') as HTMLElement).getByRole('button', { name: 'Undo' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo changes' })
    const rows = within(dialog).getAllByRole('listitem')
    await act(async () => { fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Undo' })) })
    await waitFor(() => { expect(within(rows[0]!).getByRole('alert').textContent).toBe('Could not undo this file') })
    await act(async () => { fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Undo' })) })
    await waitFor(() => { expect(within(rows[1]!).getByRole('alert').textContent).toBe('Undo is not available for this turn') })
    expect(view.decisions.snapshot(1).reverted.size).toBe(0)
  })
})

describe('EditedFilesDock on a phone', () => {
  const swipe = (card: HTMLElement, travel: number): void => {
    const surface = card.querySelector('[class*="_card_"]') as HTMLElement
    const move = (type: string, x: number): void => {
      fireEvent(surface, new MouseEvent(type, { clientX: x, bubbles: true }))
    }
    move('pointerdown', 100)
    move('pointermove', 100 + travel)
    move('pointerup', 100 + travel)
  }
  const nodes = [
    toolNode('k1', [{ path: '/w/src/a.ts', linesAdded: 1, linesRemoved: 1 }], [{ path: '/w/src/a.ts', oldText: 'old', newText: 'new' }]),
    toolNode('k2', [{ path: '/w/b.ts', linesAdded: 10, linesRemoved: 0 }]),
    toolNode('k3', [{ path: '/w/c.ts', linesAdded: 1, linesRemoved: 0 }]),
  ]

  const open = (options: Options = {}) => {
    document.documentElement.dataset.presentation = 'mobile'
    HTMLElement.prototype.setPointerCapture = vi.fn()
    const view = mount({ nodes, ...options })
    fireEvent.click(screen.getByRole('button', { name: 'Show edited files' }))
    return { ...view, sheet: screen.getByRole('dialog', { name: 'Changes' }) }
  }

  it('opens the review sheet from the summary instead of the dropdown', () => {
    const { sheet, container } = open()
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(3)
    expect(container.querySelectorAll('[data-edited-files] li')).toHaveLength(0)
  })

  it('hides the dock while an approval waits for the user', () => {
    document.documentElement.dataset.presentation = 'mobile'
    expect(mount({ nodes, pending: true }).container.querySelector('[data-edited-files]')).toBeNull()
  })

  it('keeps a file swiped right and undoes one swiped left', async () => {
    const { sheet, decisions, revert } = open()
    swipe(sheet.querySelector('[data-review-card="/w/b.ts"]') as HTMLElement, 140)
    expect([...decisions.snapshot(1).kept]).toEqual(['/w/b.ts'])
    swipe(sheet.querySelector('[data-review-card="/w/c.ts"]') as HTMLElement, -140)
    await waitFor(() => { expect(revert).toHaveBeenCalledWith(1, ['/w/c.ts']) })
  })

  it('springs back a short drag and ignores a cancelled one', () => {
    const { sheet, decisions, revert } = open()
    const card = sheet.querySelector('[data-review-card="/w/b.ts"]') as HTMLElement
    swipe(card, 30)
    const surface = card.querySelector('[class*="_card_"]') as HTMLElement
    fireEvent(surface, new MouseEvent('pointerdown', { clientX: 0, bubbles: true }))
    fireEvent(surface, new MouseEvent('pointermove', { clientX: 200, bubbles: true }))
    fireEvent(surface, new MouseEvent('pointercancel', { clientX: 200, bubbles: true }))
    // A move or end without a drag in progress is ignored.
    fireEvent(surface, new MouseEvent('pointermove', { clientX: 300, bubbles: true }))
    fireEvent(surface, new MouseEvent('pointerup', { clientX: 300, bubbles: true }))
    expect(decisions.snapshot(1).kept.size).toBe(0)
    expect(revert).not.toHaveBeenCalled()
  })

  it('opens a compact diff on tap, folds long sides, and does not open after a drag', async () => {
    const { sheet, decisions, revert } = open()
    const card = sheet.querySelector('[data-review-card="/w/src/a.ts"]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { expanded: false }))
    const diff = card.querySelector('[data-review-diff]') as HTMLElement
    expect(diff.textContent).toContain('old')
    expect(diff.textContent).toContain('new')
    // Horizontal scrolling inside the diff or tapping action buttons must not start a card swipe.
    fireEvent(diff, new MouseEvent('pointerdown', { clientX: 100, bubbles: true }))
    fireEvent(diff, new MouseEvent('pointermove', { clientX: 260, bubbles: true }))
    fireEvent(diff, new MouseEvent('pointerup', { clientX: 260, bubbles: true }))
    expect(decisions.snapshot(1).kept.size).toBe(0)
    fireEvent.click(within(card).getByRole('button', { name: 'Keep' }))
    expect([...decisions.snapshot(1).kept]).toEqual(['/w/src/a.ts'])
    const bare = sheet.querySelector('[data-review-card="/w/b.ts"]') as HTMLElement
    fireEvent.click(within(bare).getByRole('button', { expanded: false }))
    expect(bare.textContent).toContain('No diff is available for this file.')
    swipe(bare, 20)
    fireEvent.click(within(bare).getByRole('button', { expanded: true }))
    expect(bare.querySelector('[data-review-diff]')).not.toBeNull()
    fireEvent.click(within(bare).getByRole('button', { name: 'Undo' }))
    await waitFor(() => { expect(revert).toHaveBeenCalledWith(1, ['/w/b.ts']) })
  })

  it('shows an undo failure on the card and closes itself once nothing is left to review', async () => {
    const revert = async (_turn: number, paths: readonly string[]): Promise<RevertOutcome> => ({
      reverted: [], failed: paths.map(path => ({ path, reason: 'failed' as const })),
    })
    const { sheet, decisions } = open({ revert })
    swipe(sheet.querySelector('[data-review-card="/w/b.ts"]') as HTMLElement, -140)
    await waitFor(() => { expect(within(sheet).getByRole('alert').textContent).toBe('Could not undo this file') })
    decisions.keep(1, ['/w/src/a.ts', '/w/b.ts', '/w/c.ts'])
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Changes' })).toBeNull() })
  })

  it('dismisses the sheet from Escape', () => {
    open()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Changes' })).toBeNull()
  })
})
