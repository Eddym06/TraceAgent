// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  TaskChecklist, TaskProgress,
  type TaskChecklistItem, type TaskChecklistLabels,
} from '@eddym06/traceagent-client-ui-primitives'

afterEach(cleanup)

const labels: TaskChecklistLabels = {
  list: 'Tasks',
  statuses: { pending: 'Pending', in_progress: 'In progress', completed: 'Completed' },
}

const ITEMS: readonly TaskChecklistItem[] = [
  { id: 't1', content: 'Read the config', status: 'completed' },
  { id: 't2', content: 'Write the test', status: 'in_progress' },
  { id: 't3', content: 'Run the suite', status: 'pending' },
]

describe('TaskChecklist', () => {
  it('lists every task under one accessible name, with its status as the glyph name', () => {
    render(<TaskChecklist items={ITEMS} labels={labels} />)
    const list = screen.getByRole('list', { name: 'Tasks' })
    const rows = list.querySelectorAll('li')
    expect([...rows].map(row => row.getAttribute('data-status'))).toEqual(['completed', 'in_progress', 'pending'])
    expect(screen.getByRole('img', { name: 'Completed' })).toBeDefined()
    expect(screen.getByRole('img', { name: 'In progress' })).toBeDefined()
    expect(screen.getByRole('img', { name: 'Pending' })).toBeDefined()
    expect(screen.getByText('Write the test')).toBeDefined()
  })

  it('draws a different glyph per status', () => {
    const { container } = render(<TaskChecklist items={ITEMS} labels={labels} />)
    expect(container.querySelector('.glyphCompleted .tick, [class*="glyphCompleted"] [class*="tick"]')).not.toBeNull()
    expect(container.querySelector('[class*="glyphActive"] [class*="arc"]')).not.toBeNull()
    expect(container.querySelector('[class*="glyphPending"]')).not.toBeNull()
  })

  it('keeps a row when only its status changes, and restarts the glyph for the new status', () => {
    const { container, rerender } = render(<TaskChecklist items={ITEMS} labels={labels} />)
    const row = container.querySelectorAll('li')[1]
    const before = row?.querySelector('[role="img"]')
    rerender(<TaskChecklist items={ITEMS.map(item => item.id === 't2' ? { ...item, status: 'completed' } : item)} labels={labels} />)
    const after = container.querySelectorAll('li')[1]
    expect(after).toBe(row)
    expect(after?.getAttribute('data-status')).toBe('completed')
    expect(after?.querySelector('[role="img"]')).not.toBe(before)
  })

  it('keys a task without an id by its position and text, and accepts an extra class', () => {
    const legacy: TaskChecklistItem[] = [{ content: 'Old task', status: 'pending' }, { content: 'Other task', status: 'pending' }]
    const { container } = render(<TaskChecklist items={legacy} labels={labels} className="extra" />)
    expect(container.querySelector('ul')?.className).toContain('extra')
    expect(container.querySelectorAll('li')).toHaveLength(2)
  })
})

describe('TaskProgress', () => {
  it('reports done of total as a progress bar and sets the fill ratio', () => {
    render(<TaskProgress done={2} total={5} label="2 of 5" />)
    const bar = screen.getByRole('progressbar', { name: '2 of 5' })
    expect(bar.getAttribute('aria-valuenow')).toBe('2')
    expect(bar.getAttribute('aria-valuemax')).toBe('5')
    expect(bar.style.getPropertyValue('--task-progress')).toBe('0.4')
  })

  it('shows an empty bar for an empty list and never overfills', () => {
    const { rerender } = render(<TaskProgress done={0} total={0} label="none" className="slim" />)
    const bar = screen.getByRole('progressbar', { name: 'none' })
    expect(bar.style.getPropertyValue('--task-progress')).toBe('0')
    expect(bar.className).toContain('slim')
    rerender(<TaskProgress done={9} total={3} label="over" />)
    expect(screen.getByRole('progressbar', { name: 'over' }).style.getPropertyValue('--task-progress')).toBe('1')
  })
})

describe('TaskProgress segments', () => {
  it('cuts the bar into one segment per task and extends an accent run over the active ones', () => {
    const { container } = render(<TaskProgress done={1} active={2} total={5} label="1 of 5" />)
    const bar = screen.getByRole('progressbar', { name: '1 of 5' })
    expect(bar.style.getPropertyValue('--task-total')).toBe('5')
    expect(bar.style.getPropertyValue('--task-progress')).toBe('0.2')
    expect(bar.style.getPropertyValue('--task-active')).toBe('0.4')
    expect(container.querySelectorAll('[class*="fill"]')).toHaveLength(2)
  })

  it('draws no accent run without active tasks and never counts past the end', () => {
    const { container, rerender } = render(<TaskProgress done={2} total={4} label="plain" />)
    expect(container.querySelectorAll('[class*="fill"]')).toHaveLength(1)
    rerender(<TaskProgress done={3} active={9} total={4} label="over" />)
    const bar = screen.getByRole('progressbar', { name: 'over' })
    expect(bar.style.getPropertyValue('--task-active')).toBe('0.25')
    rerender(<TaskProgress done={0} active={0} total={0} label="empty" />)
    expect(screen.getByRole('progressbar', { name: 'empty' }).style.getPropertyValue('--task-total')).toBe('1')
  })
})
