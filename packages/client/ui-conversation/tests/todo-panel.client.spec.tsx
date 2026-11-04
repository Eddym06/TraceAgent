// @vitest-environment jsdom
/**
 * Todo display acceptance: the TodoPanel plan strip (empty-hidden, status rows
 * including several `in_progress` at once, collapse), and its TodoDock
 * adapter (selects the plan off the session snapshot and follows changes).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import type { TodoItem } from '@eddym06/traceagent-tool-todo/client'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import type { TodoDockProps } from '../src/client/skeleton/TodoPanel.tsx'
import { TodoDock, TodoPanel, todoDockEntry } from '../src/client/skeleton/TodoPanel.tsx'
import { NS, en } from '../src/client/locales.ts'

const t: TodoDockProps['t'] = makeTranslate(en, commonEn)

afterEach(cleanup)

const LIST: TodoItem[] = [
  { content: 'Scaffold', status: 'completed' },
  { content: 'Write components', status: 'in_progress' },
  { content: 'Add tests', status: 'pending' },
]

/** A parallel plan: three tasks running at once (concurrent subagents). */
const PARALLEL: TodoItem[] = [
  { content: 'Scaffold', status: 'completed' },
  { content: 'Write components', status: 'in_progress' },
  { content: 'Run background build', status: 'in_progress' },
  { content: 'Read source', status: 'in_progress' },
  { content: 'Add tests', status: 'pending' },
]

describe('TodoPanel', () => {
  it('renders nothing while the list is empty', () => {
    const { container } = render(<TodoPanel todos={[]} t={t} />)
    expect(container.innerHTML).toBe('')
  })

  it('folds away while the chat shows the full list, and keeps its button out of the tab order', () => {
    render(<TodoPanel todos={LIST} t={t} covered />)
    const panel = screen.getByTestId('todo-panel')
    expect(panel.getAttribute('data-covered')).toBe('true')
    expect(panel.getAttribute('aria-hidden')).toBe('true')
    expect(panel.querySelector('button')!.getAttribute('tabindex')).toBe('-1')
  })

  it('starts collapsed with the per-status count summary visible', () => {
    render(<TodoPanel todos={LIST} t={t} />)
    expect(screen.getByTestId('todo-panel')).toBeTruthy()
    expect(screen.getByText('Plan')).toBeTruthy()
    expect(screen.getByText('1 completed · 1 in progress · 1 pending')).toBeTruthy()
    expect(screen.getByRole('button', { expanded: false })).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('omits the completed segment while nothing is done yet', () => {
    render(<TodoPanel todos={[
      { content: 'Write components', status: 'in_progress' },
      { content: 'Add tests', status: 'pending' },
    ]} t={t} />)
    expect(screen.getByText('1 in progress · 1 pending')).toBeTruthy()
    expect(screen.queryByText(/completed/)).toBeNull()
  })

  it('expands to show one row per item with its status glyph', () => {
    render(<TodoPanel todos={LIST} t={t} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const items = screen.getAllByRole('listitem')
    expect(items.map(li => li.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'pending'])
    expect(screen.getByText('Scaffold')).toBeTruthy()
    expect(screen.getByText('Write components')).toBeTruthy()
    // Each status row carries an SVG glyph (not a text bullet).
    expect(items.every(li => li.querySelector('svg') !== null)).toBe(true)
  })

  it('collapse hides an expanded list; expand restores; header keeps the count summary', () => {
    render(<TodoPanel todos={LIST} t={t} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const header = screen.getByRole('button', { expanded: true })
    fireEvent.click(header)
    expect(screen.queryByRole('list')).toBeNull()
    // Collapsed header is title + progress only (no in-progress content hint).
    expect(screen.getByText('1 completed · 1 in progress · 1 pending')).toBeTruthy()
    expect(screen.queryByText('Write components')).toBeNull()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('marks every parallel active item, and counts them all in the header', () => {
    render(<TodoPanel todos={PARALLEL} t={t} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    // An unconditional in-progress cap would make this list unreachable: three
    // items carry the in-progress glyph at once, and the header counts all three.
    const statuses = screen.getAllByRole('listitem').map(li => li.getAttribute('data-status'))
    expect(statuses.filter(s => s === 'in_progress')).toHaveLength(3)
    expect(screen.getByText('Run background build')).toBeTruthy()
    expect(screen.getByText('Read source')).toBeTruthy()
    expect(screen.getByText('1 completed · 3 in progress · 1 pending')).toBeTruthy()
  })

  it('an all-completed list collapses the summary to the done count alone', () => {
    render(<TodoPanel todos={[{ content: 'All done', status: 'completed' }]} t={t} />)
    expect(screen.getByRole('button', { expanded: false })).toBeTruthy()
    expect(screen.queryByText('All done')).toBeNull()
    expect(screen.getByText('1 completed')).toBeTruthy()
    expect(screen.queryByText(/in progress|pending/)).toBeNull()
  })
})

/** Dock props stub: the adapter reads the 'todos' and 'goal' projections; the rest of the owner share is unused. */
function dockProps(
  store: ReturnType<typeof createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>>,
  goal: unknown = null,
): TodoDockProps {
  const useProjection = (key: string, selector?: (v: unknown) => unknown) =>
    bindSnapshotSelector(store)(s => (selector ?? (v => v))(key === 'goal' ? goal : s.value))
  return { useProjection, t } as unknown as TodoDockProps
}

describe('TodoDock', () => {
  it('reads the host-computed todos projection and follows pushed updates', () => {
    const store = createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>({ value: undefined })
    render(<TodoDock {...dockProps(store)} />)
    // Capability absent (no baseline/frame yet) renders nothing.
    expect(screen.queryByTestId('todo-panel')).toBeNull()
    act(() => { store.set({ value: LIST }) })
    expect(screen.getByText('1 completed · 1 in progress · 1 pending')).toBeTruthy()
    // The pre-first-write whole value (null) retires the strip (the panel owns no data).
    act(() => { store.set({ value: null }) })
    expect(screen.queryByTestId('todo-panel')).toBeNull()
  })

  it('steps aside while a goal is showing, because the goal strip carries the tasks', () => {
    const store = createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>({ value: LIST })
    const showing = render(<TodoDock {...dockProps(store, { goal: { phase: 'active' } })} />)
    expect(showing.container.firstChild).toBeNull()
    showing.unmount()
    const paused = render(<TodoDock {...dockProps(store, { goal: { phase: 'paused' } })} />)
    expect(paused.container.firstChild).toBeNull()
    paused.unmount()
    // A finished goal has no strip, so the tasks come back on their own.
    render(<TodoDock {...dockProps(store, { goal: { phase: 'complete' } })} />)
    expect(screen.getByTestId('todo-panel')).toBeTruthy()
  })

  it('shows the strip when the goal capability is absent or no goal is set', () => {
    const store = createSnapshotStore<{ value: readonly TodoItem[] | null | undefined }>({ value: LIST })
    const absent = render(<TodoDock {...dockProps(store, undefined)} />)
    expect(screen.getByTestId('todo-panel')).toBeTruthy()
    absent.unmount()
    render(<TodoDock {...dockProps(store, null)} />)
    expect(screen.getByTestId('todo-panel')).toBeTruthy()
  })

  it('registers right after the goal and before the queue entries', () => {
    expect(todoDockEntry.name).toBe('conversation-todo-dock')
    expect(todoDockEntry.inject).toEqual(['slots'])
    const register = vi.fn(() => () => undefined)
    const inject = vi.fn((_name: string, callback: () => () => void) => callback())
    todoDockEntry.apply({ slots: { inject, register } } as never)
    expect(inject).toHaveBeenCalledWith('conversation.input.dock', expect.any(Function))
    expect(register).toHaveBeenCalledWith({ name: 'conversation.input.dock', id: 'todo', order: 15, locale: NS }, TodoDock)
  })
})
