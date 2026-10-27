// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { EditedFilesDock, type EditedFilesDockProps, type RevertOutcome } from '../src/client/chat/EditedFilesDock.tsx'
import { ReviewDecisionStore } from '../src/client/chat/review-edits.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(cleanup)

function toolNode(key: string, rows: { path: string; linesAdded: number; linesRemoved: number }[]) {
  return { key, kind: 'tool-call', data: { root: { kind: 'tool-result', isError: false, meta: { fileDeltas: rows } } } }
}

interface Options {
  running?: boolean
  ended?: boolean
  turns?: number[]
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
    timeline: { turnOrder: options.turns ?? [1] },
    legacy: { turnEnds: new Map((options.ended ?? true) ? [[1, 0]] : []) },
    locations: { getTurn: () => keys },
    nodes: {
      source: () => ({ subscribe: () => () => {} }),
      get: (key: string) => byKey.get(key),
    },
  }
  const decisions = new ReviewDecisionStore('test')
  const succeed = async (_turn: number, paths: readonly string[]): Promise<RevertOutcome> => ({ reverted: paths, failed: [] })
  const revert = vi.fn(options.revert ?? succeed)
  const props = {
    useChat: (selector: (value: typeof snapshot) => unknown) => selector(snapshot),
    useSession: (selector: (value: { running: boolean }) => unknown) => selector({ running: options.running ?? false }),
    decisions,
    revert,
    t,
  } as unknown as EditedFilesDockProps
  return { ...render(<EditedFilesDock {...props} />), decisions, revert }
}

describe('EditedFilesDock', () => {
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
