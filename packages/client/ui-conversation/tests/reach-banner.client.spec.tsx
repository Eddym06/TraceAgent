// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { ReachBanner } from '../src/client/mobile/ReachBanner.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('ReachBanner', () => {
  it('explains a computer that stays unreachable, and leaves when it answers', () => {
    vi.useFakeTimers()
    const t = makeTranslate(en) as never
    const view = render(<ReachBanner connection="connected" t={t} />)
    expect(screen.queryByRole('status')).toBeNull()
    view.rerender(<ReachBanner connection="connecting" t={t} />)
    // A short drop passes unannounced.
    act(() => { vi.advanceTimersByTime(3_999) })
    expect(screen.queryByRole('status')).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(screen.getByRole('status').textContent).toContain(en['mobile.reach.title'])
    view.rerender(<ReachBanner connection="disconnected" t={t} />)
    expect(screen.getByRole('status')).toBeTruthy()
    view.rerender(<ReachBanner connection="connected" t={t} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says nothing before the first connection outcome', () => {
    render(<ReachBanner connection={undefined} t={makeTranslate(en) as never} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
