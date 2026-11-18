import { describe, expect, it } from 'vitest'
import { formatClock } from '../src/index.ts'

describe('formatClock', () => {
  it('formats seconds and minutes', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(9_999)).toBe('0:09')
    expect(formatClock(84_000)).toBe('1:24')
  })

  it('adds hours from one hour and pads minutes', () => {
    expect(formatClock(3_600_000)).toBe('1:00:00')
    expect(formatClock(3_725_000)).toBe('1:02:05')
  })

  it('clamps a negative duration to zero', () => {
    expect(formatClock(-5_000)).toBe('0:00')
  })
})
