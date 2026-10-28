// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locale.ts'
import {
  formatElapsed, TaskIsland, TaskIslandContext, useTurnTasks, type TaskIslandState,
} from '../src/client/chat/TaskIsland.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const t = makeTranslate(en) as never

const TODOS = [
  { id: 't1', content: 'Read the config', status: 'completed' },
  { id: 't2', content: 'Write the test', status: 'in_progress' },
  { id: 't3', content: 'Run the suite', status: 'pending' },
] as const

describe('TaskIsland', () => {
  it('shows the plan with its progress and one row per task', () => {
    render(<TaskIsland todos={TODOS} recessed={false} t={t} />)
    expect(screen.getByText(en['tasks.title'])).toBeTruthy()
    expect(screen.getByText('1 of 3')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('list', { name: en['tasks.list'] })).toBeTruthy()
  })

  it('renders nothing for an empty list', () => {
    const { container } = render(<TaskIsland todos={[]} recessed={false} t={t} />)
    expect(container.firstChild).toBeNull()
  })

  it('collapses and expands from its header', () => {
    const { container } = render(<TaskIsland todos={TODOS} recessed={false} t={t} />)
    const island = container.querySelector('[data-task-island]')
    const toggle = screen.getByRole('button', { name: en['tasks.toggle'] })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(island?.hasAttribute('data-collapsed')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(island?.hasAttribute('data-collapsed')).toBe(false)
  })

  it('steps aside while the process is open: hidden from assistive tech and out of the tab order', () => {
    const { container, rerender } = render(<TaskIsland todos={TODOS} recessed={false} t={t} />)
    const island = container.querySelector('[data-task-island]')
    expect(island?.hasAttribute('data-recessed')).toBe(false)
    expect(island?.hasAttribute('aria-hidden')).toBe(false)
    rerender(<TaskIsland todos={TODOS} recessed t={t} />)
    expect(island?.hasAttribute('data-recessed')).toBe(true)
    expect(island?.getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('button', { hidden: true }).getAttribute('tabindex')).toBe('-1')
  })

  it('marks a finished plan', () => {
    const done = TODOS.map(item => ({ ...item, status: 'completed' as const }))
    const { container } = render(<TaskIsland todos={done} recessed={false} t={t} />)
    expect(container.querySelector('[data-task-island]')?.hasAttribute('data-complete')).toBe(true)
    expect(screen.getByText('3 of 3')).toBeTruthy()
  })
})

describe('formatElapsed', () => {
  it('counts minutes and seconds, then hours', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(999)).toBe('0:00')
    expect(formatElapsed(42_000)).toBe('0:42')
    expect(formatElapsed(61_000)).toBe('1:01')
    expect(formatElapsed(3_599_000)).toBe('59:59')
    expect(formatElapsed(3_600_000)).toBe('1:00:00')
    expect(formatElapsed(3_725_000)).toBe('1:02:05')
  })

  it('never shows a negative time', () => {
    expect(formatElapsed(-5_000)).toBe('0:00')
  })
})

describe('TaskIsland timer', () => {
  it('counts up every second while the Turn runs', () => {
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    const { container } = render(<TaskIsland todos={TODOS} recessed={false} startedAt={100_000 - 65_000} t={t} />)
    const timer = (): string | null | undefined => container.querySelector('[data-timer]')?.textContent
    expect(timer()).toBe('1:05')
    act(() => { vi.advanceTimersByTime(3000) })
    expect(timer()).toBe('1:08')
  })

  it('stops at the end of the Turn and no longer ticks', () => {
    vi.useFakeTimers()
    vi.setSystemTime(500_000)
    const { container } = render(<TaskIsland todos={TODOS} recessed={false} startedAt={100_000} endedAt={190_000} t={t} />)
    expect(container.querySelector('[data-timer]')?.textContent).toBe('1:30')
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(container.querySelector('[data-timer]')?.textContent).toBe('1:30')
  })

  it('shows no timer while the start of the Turn is unknown', () => {
    const { container } = render(<TaskIsland todos={TODOS} recessed={false} t={t} />)
    expect(container.querySelector('[data-timer]')).toBeNull()
  })

  it('clears its interval when the Turn ends or the island unmounts', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const { rerender, unmount } = render(<TaskIsland todos={TODOS} recessed={false} startedAt={0} t={t} />)
    expect(vi.getTimerCount()).toBe(1)
    rerender(<TaskIsland todos={TODOS} recessed={false} startedAt={0} endedAt={9_000} t={t} />)
    expect(vi.getTimerCount()).toBe(0)
    rerender(<TaskIsland todos={TODOS} recessed={false} startedAt={0} t={t} />)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useTurnTasks', () => {
  function Probe({ turnKey }: { readonly turnKey: string }) {
    return <span data-testid="count">{useTurnTasks(turnKey).length}</span>
  }
  function show(state: TaskIslandState, turnKey: string): string {
    cleanup()
    render(<TaskIslandContext.Provider value={state}><Probe turnKey={turnKey} /></TaskIslandContext.Provider>)
    return screen.getByTestId('count').textContent
  }

  it('gives the list only to the newest Turn', () => {
    expect(show({ todos: TODOS, turnKey: 'turn-2' }, 'turn-2')).toBe('3')
    expect(show({ todos: TODOS, turnKey: 'turn-2' }, 'turn-1')).toBe('0')
  })

  it('gives nothing while the projection is absent, unwritten, or the Turn is unknown', () => {
    expect(show({ todos: undefined, turnKey: 'turn-1' }, 'turn-1')).toBe('0')
    expect(show({ todos: null, turnKey: 'turn-1' }, 'turn-1')).toBe('0')
    expect(show({ todos: TODOS, turnKey: undefined }, 'turn-1')).toBe('0')
  })

  it('defaults to no list without a provider', () => {
    cleanup()
    render(<Probe turnKey="turn-1" />)
    expect(screen.getByTestId('count').textContent).toBe('0')
  })
})
