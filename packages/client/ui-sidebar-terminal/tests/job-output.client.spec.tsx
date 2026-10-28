// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { JobOutputBody, type JobOutputBodyProps, type JobReading } from '../src/client/JobOutputBody.tsx'
import { en } from '../src/client/locales.ts'

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function reading(over: Partial<JobReading['job']> = {}, text = 'line one\nline two\n', omitted = 0): JobReading {
  return {
    job: { id: 'bash-1', kind: 'bash', label: 'pnpm test', status: 'running', startedAt: 0, ...over },
    text,
    omitted,
  }
}

function mount(options: {
  jobId?: string | undefined
  read?: JobOutputBodyProps['read']
  stop?: JobOutputBodyProps['stop']
} = {}) {
  const read = options.read ?? vi.fn().mockResolvedValue(reading())
  const stop = options.stop ?? vi.fn().mockResolvedValue(undefined)
  const props = {
    sessionId: 's-1',
    useTabInfo: () => ({
      tab: { navigation: { params: 'jobId' in options ? (options.jobId === undefined ? undefined : { jobId: options.jobId }) : { jobId: 'bash-1' }, revision: 1 } },
    }),
    read,
    stop,
    t: makeTranslate(en),
  } as unknown as JobOutputBodyProps
  const view = render(<JobOutputBody {...props} />)
  return { view, read, stop }
}

describe('JobOutputBody', () => {
  it('invites the user to pick a task when none was named', () => {
    mount({ jobId: undefined })
    expect(screen.getByText(en['job.none'])).toBeDefined()
  })

  it('shows the command, the state, and the output of a live task, then keeps reading while it runs', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce(reading())
      .mockResolvedValue(reading({}, 'line one\nline two\nline three\n'))
    mount({ read })
    await screen.findByText('line two')
    expect(screen.getByTitle('pnpm test')).toBeDefined()
    expect(screen.getByText(en['job.status.running'])).toBeDefined()
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100) })
    await screen.findByText('line three')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('stops polling once the task settles, after one last reading', async () => {
    const read = vi.fn().mockResolvedValue(reading({ status: 'completed', finishedAt: 5 }))
    mount({ read })
    await screen.findByText(en['job.status.completed'])
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(read).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: en['job.stop'] })).toBeNull()
  })

  it('stops the task from the Stop button and reports a refusal', async () => {
    const stop = vi.fn().mockResolvedValueOnce('nope').mockResolvedValue(undefined)
    mount({ stop })
    const button = await screen.findByRole('button', { name: en['job.stop'] })
    fireEvent.click(button)
    expect(stop).toHaveBeenCalledWith('s-1', 'bash-1')
    await screen.findByText('The task could not be stopped: nope')
    expect(screen.getByRole('button', { name: en['job.stop'] })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en['job.stop'] }))
    await screen.findByRole('button', { name: en['job.stopping'] })
  })

  it('says so when nothing was printed, and when earlier output was dropped', async () => {
    mount({ read: vi.fn().mockResolvedValue(reading({}, '', 40)) })
    await screen.findByText(en['job.noOutput'])
    expect(screen.getByText('Earlier output was dropped (40 characters).')).toBeDefined()
  })

  it('reports a task the Host no longer has', async () => {
    mount({ read: vi.fn().mockResolvedValue({ error: 'gone' }) })
    await screen.findByText('This task is no longer available: gone')
  })

  it('copies the output and toggles following', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    mount()
    await screen.findByText('line one')
    fireEvent.click(screen.getByRole('button', { name: en['job.copy'] }))
    await waitFor(() => { expect(screen.getByRole('button', { name: en['job.copied'] })).toBeDefined() })
    const follow = screen.getByRole('button', { name: en['job.follow'] })
    expect(follow.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(follow)
    expect(follow.getAttribute('aria-pressed')).toBe('false')
  })
})
