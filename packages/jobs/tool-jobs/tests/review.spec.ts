import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@eddym06/cordis'
import { installReviewSchedule, reviewNotice } from '../src/review.ts'

function setup(schedule: number[]) {
  let clock = 1_000_000
  const timers: { at: number; callback: () => void; cleared: boolean }[] = []
  const injected: string[] = []
  const owner = { id: 's1', inject: (message: { content: { text: string }[] }) => { injected.push(message.content[0]!.text) } }
  const job = { id: 'bash-1', label: 'npm run dev', status: 'running', startedAt: clock, ownerSession: 's1' }
  let listener: ((owner: unknown) => void) | undefined
  const ctx = {
    jobs: { list: () => [job], onJobsChanged: (fn: typeof listener) => { listener = fn; return () => undefined } },
    effect: () => undefined,
  } as unknown as Context
  installReviewSchedule(ctx, schedule, () => clock, {
    set: (callback, ms) => { const timer = { at: clock + ms, callback, cleared: false }; timers.push(timer); return timer },
    clear: (handle) => { (handle as { cleared: boolean }).cleared = true },
  })
  const advance = (ms: number): void => {
    clock += ms
    for (const timer of timers) if (!timer.cleared && timer.at <= clock) { timer.cleared = true; timer.callback() }
  }
  return { job, owner, notify: () => { listener!(owner) }, advance, injected, timers }
}

describe('job review schedule', () => {
  it('reminds the owner at each scheduled time while the job runs, then stops', () => {
    const { owner, notify, advance, injected } = setup([120, 600])
    notify()
    advance(119_000)
    expect(injected).toHaveLength(0)
    advance(2_000)
    expect(injected).toHaveLength(1)
    expect(injected[0]).toContain('bash-1')
    expect(injected[0]).toContain('Next review in 8 min')
    advance(480_000)
    expect(injected).toHaveLength(2)
    expect(injected[1]).toContain('last scheduled review')
    advance(3_600_000)
    expect(injected).toHaveLength(2)
    expect(owner.id).toBe('s1')
  })

  it('sends nothing once the job settled, and arms a job only once', () => {
    const { job, notify, advance, injected, timers } = setup([120])
    notify()
    notify()
    expect(timers).toHaveLength(1)
    job.status = 'completed'
    advance(200_000)
    expect(injected).toHaveLength(0)
  })

  it('never reviews a service, which is meant to keep running', () => {
    const { job, notify, advance, injected, timers } = setup([120])
    Object.assign(job, { service: true })
    notify()
    advance(3_600_000)
    expect(timers).toHaveLength(0)
    expect(injected).toHaveLength(0)
  })

  it('an empty schedule disables reviews', () => {
    const { notify, timers } = setup([])
    expect(() => { notify() }).toThrow()
    expect(timers).toHaveLength(0)
  })

  it('words the notice for minutes and seconds', () => {
    expect(reviewNotice({ id: 'j', label: 'x', status: 'running', startedAt: 0, reported: false, kind: 'bash' } as never, 60, undefined)).toContain('60 s')
    expect(reviewNotice({ id: 'j', label: 'x', status: 'running', startedAt: 0, reported: false, kind: 'bash' } as never, 600, 1200)).toContain('10 min')
    vi.fn()
  })
})
