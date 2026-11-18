// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { SessionJob as JobView } from '@eddym06/traceagent-api-session-controller/types'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { BackgroundChip, type BackgroundChipProps } from '../src/client/BackgroundChip.tsx'
import { backgroundRows, isLiveJob } from '../src/client/background.ts'
import { en } from '../src/client/locales.ts'

const START = 1_700_000_000_000
const SESSION = 's1' as SessionId
const CHILD = 'child' as SessionId

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function job(over: Partial<JobView> = {}): JobView {
  return { id: 'j1' as JobView['id'], kind: 'bash', label: 'pnpm dev', status: 'running', startedAt: START - 5_000, ...over }
}

function list(jobs: readonly JobView[], childRunning?: boolean): SessionListState {
  return {
    ids: [SESSION],
    byId: childRunning === undefined
      ? {}
      : {
        [CHILD]: { id: CHILD, displayTitle: 'Review types', origin: 'subagent', parentId: SESSION, running: childRunning },
        other: { id: 'other', displayTitle: 'Other', origin: 'subagent', parentId: 'x', running: true },
        plain: { id: 'plain', displayTitle: 'Plain', running: true },
      },
    current: SESSION,
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: { [SESSION]: jobs },
    currentAddress: undefined,
  } as unknown as SessionListState
}

describe('backgroundRows', () => {
  it('puts live work first in start order and settled jobs newest first', () => {
    const seen = new Map<string, number>()
    const rows = backgroundRows(SESSION, list([
      job({ id: 'old' as JobView['id'], status: 'completed', finishedAt: START - 3_000 }),
      job({ id: 'new' as JobView['id'], status: 'failed', finishedAt: START - 1_000 }),
      job({ id: 'late' as JobView['id'], startedAt: START - 1_000 }),
      job({ id: 'early' as JobView['id'], status: 'stopping', startedAt: START - 9_000 }),
    ], true), seen, START)
    expect(rows.map(row => row.id)).toEqual(['early', 'late', CHILD, 'new', 'old'])
    expect(rows.find(row => row.id === CHILD)).toMatchObject({ kind: 'subagent', live: true, startedAt: START })
  })

  it('keeps the first-seen time of a subagent and skips finished or foreign ones', () => {
    const seen = new Map<string, number>()
    backgroundRows(SESSION, list([], true), seen, START)
    expect(backgroundRows(SESSION, list([], true), seen, START + 9_000)[0]!.startedAt).toBe(START)
    expect(backgroundRows(SESSION, list([], false), new Map(), START)).toEqual([])
    expect(backgroundRows('missing' as SessionId, { ...list([]), jobsBySession: {} }, new Map(), START)).toEqual([])
  })

  it('falls back to the start time for settled jobs that never recorded a finish', () => {
    const rows = backgroundRows(SESSION, list([
      job({ id: 'a' as JobView['id'], status: 'killed', startedAt: START - 2_000 }),
      job({ id: 'b' as JobView['id'], status: 'killed', startedAt: START - 1_000 }),
      job({ id: 'c' as JobView['id'], status: 'completed', startedAt: START - 9_000, finishedAt: START - 500 }),
    ]), new Map(), START)
    expect(rows.map(row => row.id)).toEqual(['c', 'b', 'a'])
    expect(rows.find(row => row.id === 'a')).not.toHaveProperty('finishedAt')
  })

  it('treats running and stopping as live', () => {
    expect(isLiveJob(job())).toBe(true)
    expect(isLiveJob(job({ status: 'stopping' }))).toBe(true)
    expect(isLiveJob(job({ status: 'killed' }))).toBe(false)
  })
})

function mount(state: SessionListState, stopJob = vi.fn(), stopSubagent = vi.fn()) {
  const props = {
    sessionId: SESSION,
    useSessions: <T,>(select: (snapshot: SessionListState) => T): T => select(state),
    stopJob,
    stopSubagent,
    t: makeTranslate(en),
  } as unknown as BackgroundChipProps
  return { ...render(<BackgroundChip {...props} />), stopJob, stopSubagent }
}

describe('BackgroundChip', () => {
  it('shows the live count with a spinner and opens the sheet with each row and its clock', () => {
    mount(list([job(), job({ id: 'done' as JobView['id'], label: 'build', status: 'completed', startedAt: START - 70_000, finishedAt: START - 10_000 })], true))
    const chip = screen.getByRole('button', { name: /Background/ })
    expect(chip.getAttribute('data-live')).toBe('true')
    expect(chip.querySelector('[data-count]')!.textContent).toBe('2')
    fireEvent.click(chip)
    const sheet = screen.getByRole('dialog', { name: 'Background' })
    const rows = within(sheet).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.textContent).toContain('0:05')
    expect(rows[1]!.textContent).toContain('Subagent')
    expect(rows[2]!.textContent).toContain('Finished · 1:00')
  })

  it('ticks the clocks while the sheet is open and stops when it closes', () => {
    mount(list([job()]))
    fireEvent.click(screen.getByRole('button', { name: /Background/ }))
    expect(screen.getByRole('dialog').textContent).toContain('0:05')
    act(() => { vi.advanceTimersByTime(3_000) })
    expect(screen.getByRole('dialog').textContent).toContain('0:08')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('stops a job through its session and a subagent through its own id', () => {
    const { stopJob, stopSubagent } = mount(list([job()], true))
    fireEvent.click(screen.getByRole('button', { name: /Background/ }))
    const [first, second] = screen.getAllByRole('button', { name: 'Stop' })
    fireEvent.click(first!)
    expect(stopJob).toHaveBeenCalledWith(SESSION, 'j1')
    fireEvent.click(second!)
    expect(stopSubagent).toHaveBeenCalledWith(CHILD)
  })

  it('shows a zero duration for a settled job without a finish time', () => {
    mount(list([job({ status: 'failed', startedAt: START - 4_000 })]))
    fireEvent.click(screen.getByRole('button', { name: /Background/ }))
    expect(screen.getByRole('dialog').textContent).toContain('Finished · 0:00')
  })

  it('says nothing runs and drops the spinner when the list is empty', () => {
    mount(list([]))
    const chip = screen.getByRole('button', { name: /Background/ })
    expect(chip.getAttribute('data-live')).toBeNull()
    expect(chip.querySelector('[data-count]')!.textContent).toBe('0')
    fireEvent.click(chip)
    expect(screen.getByText('Nothing is running in the background.')).toBeTruthy()
  })
})
