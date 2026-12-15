import { describe, expect, it, vi } from 'vitest'
import { formatLimit, killAfter } from '../src/deadline.ts'

describe('killAfter', () => {
  it('stops the process when the limit passes and says it was the cause', async () => {
    vi.useFakeTimers()
    try {
      const kill = vi.fn()
      const deadline = killAfter(kill, 1000, new Promise(() => {}))
      await vi.advanceTimersByTimeAsync(999)
      expect(kill).not.toHaveBeenCalled()
      expect(deadline.expired()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(kill).toHaveBeenCalledTimes(1)
      expect(deadline.expired()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does nothing once the process has ended, however it ended', async () => {
    vi.useFakeTimers()
    try {
      const kill = vi.fn()
      const ended = killAfter(kill, 1000, Promise.resolve())
      const failed = killAfter(kill, 1000, Promise.reject(new Error('spawn failed')))
      await vi.advanceTimersByTimeAsync(5000)
      expect(kill).not.toHaveBeenCalled()
      expect(ended.expired()).toBe(false)
      expect(failed.expired()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('formatLimit', () => {
  it('writes seconds, minutes and hours the way a person says them', () => {
    expect(formatLimit(45_000)).toBe('45 s')
    expect(formatLimit(600_000)).toBe('10 min')
    expect(formatLimit(3_600_000)).toBe('60 min')
    expect(formatLimit(2 * 3_600_000)).toBe('2 h')
  })
})
