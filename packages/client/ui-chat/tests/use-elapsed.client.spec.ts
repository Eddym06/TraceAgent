import { describe, expect, it } from 'vitest'
import { formatElapsed } from '../src/client/chat/use-elapsed.ts'

describe('formatElapsed', () => {
  it('writes minutes and zero-padded seconds', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(7_400)).toBe('0:07')
    expect(formatElapsed(65_000)).toBe('1:05')
    expect(formatElapsed(59 * 60_000 + 59_000)).toBe('59:59')
  })

  it('switches to hours from one hour and counts a negative span as zero', () => {
    expect(formatElapsed(3_600_000)).toBe('1:00:00')
    expect(formatElapsed(2 * 3_600_000 + 5 * 60_000 + 9_000)).toBe('2:05:09')
    expect(formatElapsed(-500)).toBe('0:00')
  })
})
