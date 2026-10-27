// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { SessionJob as JobView } from '@eddym06/traceagent-api-session-controller/types'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { TasksSection, type TasksSectionProps } from '../src/client/TasksSection.tsx'
import { en } from '../src/client/locales.ts'

// Live rows render `now - startedAt`, so every assertion needs a pinned clock.
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const SESSION = 'session' as SessionId
const START = 1_700_000_000_000
const t: TasksSectionProps['t'] = makeTranslate(en)

function job(over: Partial<JobView> = {}): JobView {
  return {
    id: 'bash-1' as JobView['id'],
    kind: 'bash',
    label: 'pnpm run build',
    status: 'running',
    startedAt: START,
    ...over,
  }
}

function props(
  jobs: readonly JobView[] | undefined,
  extra: { openOutput?: () => void; dismiss?: () => void } = {},
): TasksSectionProps {
  const state = {
    ids: [SESSION],
    byId: {},
    current: SESSION,
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: jobs === undefined ? {} : { [SESSION]: jobs },
    currentAddress: undefined,
  } satisfies SessionListState
  function useSessions<T>(select: (snapshot: SessionListState) => T): T {
    return select(state)
  }
  return {
    sessionId: SESSION, useSessions, t, dismiss: extra.dismiss ?? (() => {}), openOutput: extra.openOutput ?? (() => {}),
  } as unknown as TasksSectionProps
}

/** Rows in render order as `[label, status, duration]`, read from the row's own marks. */
function rows(): string[][] {
  return within(screen.getByRole('list', { name: en['list.aria'] }))
    .getAllByRole('listitem')
    .map(row => [
      row.querySelector('[title]:not([title=""])')?.textContent ?? '',
      row.getAttribute('data-job-status') ?? '',
      row.querySelector('button')?.lastElementChild?.textContent ?? '',
    ])
}

/** Render the block and unfold its list, as a click on the Background Tasks row does. */
function show(ui: ReactElement) {
  const view = render(ui)
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(en['tasks.heading']) }))
  return view
}

describe('TasksSection row', () => {
  it('is always there, counting nothing and keeping its list folded until pressed', () => {
    render(<TasksSection {...props(undefined)} />)
    const row = screen.getByRole('menuitem', { name: new RegExp(en['tasks.heading']) })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(row.textContent).toContain('0')
    expect(screen.queryByRole('list')).toBeNull()
    fireEvent.click(row)
    expect(screen.getByText(en['tasks.none'])).toBeDefined()
  })

  it('counts every job, live or settled, and marks a live one', () => {
    render(<TasksSection {...props([
      job(),
      job({ id: 'bash-2' as JobView['id'], status: 'completed', finishedAt: START + 3_000 }),
    ])} />)
    expect(screen.getByTitle('1 background job running').textContent).toBe('2')
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('folds and unfolds the list, and drops it when the last job disappears', () => {
    const { rerender } = render(<TasksSection {...props([job()])} />)
    const row = screen.getByRole('menuitem', { name: new RegExp(en['tasks.heading']) })
    fireEvent.click(row)
    expect(screen.getByRole('list', { name: en['list.aria'] })).toBeDefined()
    fireEvent.click(row)
    expect(screen.queryByRole('list')).toBeNull()
    fireEvent.click(row)
    rerender(<TasksSection {...props([])} />)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByText(en['tasks.none'])).toBeDefined()
  })
})

describe('TasksSection rows', () => {
  it('orders live jobs by start, then settled jobs newest-first', () => {
    show(<TasksSection {...props([
      job({ id: 'bash-3' as JobView['id'], label: 'old done', status: 'completed', startedAt: START, finishedAt: START + 1_000 }),
      job({ id: 'bash-4' as JobView['id'], label: 'new done', status: 'failed', startedAt: START, finishedAt: START + 9_000 }),
      job({ id: 'bash-2' as JobView['id'], label: 'later live', startedAt: START + 5_000 }),
      job({ id: 'bash-1' as JobView['id'], label: 'earlier live', startedAt: START }),
    ])} />)
    expect(rows().map(([label]) => label)).toEqual(['earlier live', 'later live', 'new done', 'old done'])
    expect(rows().map(([, status]) => status)).toEqual(['running', 'running', 'failed', 'completed'])
  })

  it('breaks a settled tie on start order so map iteration never decides it', () => {
    show(<TasksSection {...props([
      job({ id: 'bash-2' as JobView['id'], label: 'second', status: 'completed', startedAt: START + 10, finishedAt: START + 100 }),
      job({ id: 'bash-1' as JobView['id'], label: 'first', status: 'completed', startedAt: START, finishedAt: START + 100 }),
    ])} />)
    expect(rows().map(([label]) => label)).toEqual(['first', 'second'])
  })

  it('opens the task output of a row in its session and closes the menu', () => {
    const openOutput = vi.fn()
    const dismiss = vi.fn()
    show(<TasksSection {...props([
      job({ id: 'bash-7' as JobView['id'], label: 'sleep 999', status: 'killed', finishedAt: START + 2_000 }),
    ], { openOutput, dismiss })} />)
    fireEvent.click(screen.getByRole('button', { name: /sleep 999/ }))
    expect(openOutput).toHaveBeenCalledWith(SESSION, 'bash-7')
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('names every status word for assistive technology, including the stopping transition', () => {
    show(<TasksSection {...props([
      job({ id: 'bash-1' as JobView['id'], label: 'a', status: 'running' }),
      job({ id: 'bash-2' as JobView['id'], label: 'b', status: 'stopping' }),
      job({ id: 'bash-3' as JobView['id'], label: 'c', status: 'completed', finishedAt: START }),
      job({ id: 'bash-4' as JobView['id'], label: 'd', status: 'killed', finishedAt: START }),
      job({ id: 'bash-5' as JobView['id'], label: 'e', status: 'failed', finishedAt: START }),
    ])} />)
    const words = screen.getAllByRole('button').map(row => [...row.querySelectorAll(':scope > span')].at(-2)?.textContent)
    expect(new Set(words)).toEqual(new Set(['running', 'stopping', 'completed', 'cancelled', 'failed']))
  })
})

describe('TasksSection duration', () => {
  it('advances a live row once per second and freezes a settled one', () => {
    vi.setSystemTime(START + 1_000)
    show(<TasksSection {...props([
      job({ id: 'bash-1' as JobView['id'], label: 'live' }),
      job({ id: 'bash-2' as JobView['id'], label: 'done', status: 'completed', finishedAt: START + 4_000 }),
    ])} />)
    expect(rows().map(([, , duration]) => duration)).toEqual(['1s', '4s'])

    act(() => { vi.advanceTimersByTime(2_000) })
    expect(rows().map(([, , duration]) => duration)).toEqual(['3s', '4s'])
  })

  it('widens to minutes and then hours, and never shows a negative figure', () => {
    show(<TasksSection {...props([
      job({ id: 'bash-1' as JobView['id'], label: 'm', status: 'completed', finishedAt: START + 125_000 }),
      job({ id: 'bash-2' as JobView['id'], label: 'h', status: 'completed', finishedAt: START + 7_380_000 }),
      // A clock that moved backwards must not render a negative duration.
      job({ id: 'bash-3' as JobView['id'], label: 'skew', status: 'completed', startedAt: START + 5_000, finishedAt: START }),
    ])} />)
    expect(rows().map(([, , duration]) => duration)).toEqual(['2h 3m', '2m 5s', '0s'])
  })

  it('runs no clock for a block holding only settled jobs', () => {
    const interval = vi.spyOn(globalThis, 'setInterval')
    show(<TasksSection {...props([job({ status: 'completed', finishedAt: START })])} />)
    expect(interval).not.toHaveBeenCalled()
  })

  it('runs one clock while something is live', () => {
    const interval = vi.spyOn(globalThis, 'setInterval')
    show(<TasksSection {...props([job()])} />)
    expect(interval).toHaveBeenCalledTimes(1)
  })
})

describe('TasksSection wire tolerance', () => {
  it('treats a settled job with no finishedAt as zero-duration and sorts it by start', () => {
    // `finishedAt` is optional on the wire; the Host always sets it, so this
    // covers a producer or carrier that ever stops doing so.
    show(<TasksSection {...props([
      job({ id: 'bash-1' as JobView['id'], label: 'no finish', status: 'completed' }),
      job({ id: 'bash-2' as JobView['id'], label: 'finished', status: 'completed', startedAt: START - 1_000, finishedAt: START + 2_000 }),
    ])} />)
    expect(rows().map(([label, , duration]) => [label, duration])).toEqual([
      ['finished', '3s'],
      ['no finish', '0s'],
    ])
  })

  it('falls back to start order when neither settled job carries a finish time', () => {
    show(<TasksSection {...props([
      job({ id: 'bash-2' as JobView['id'], label: 'later', status: 'failed', startedAt: START + 1_000 }),
      job({ id: 'bash-1' as JobView['id'], label: 'earlier', status: 'failed', startedAt: START }),
    ])} />)
    expect(rows().map(([label]) => label)).toEqual(['later', 'earlier'])
  })
})
