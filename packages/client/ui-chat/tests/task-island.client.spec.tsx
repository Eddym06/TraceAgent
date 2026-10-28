// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locale.ts'
import { TaskIsland, TaskIslandContext, useTurnTasks, type TaskIslandState } from '../src/client/chat/TaskIsland.tsx'

afterEach(cleanup)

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
