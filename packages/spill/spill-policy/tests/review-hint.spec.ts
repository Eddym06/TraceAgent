import { describe, expect, it } from 'vitest'
import { reviewHint } from '../src/summarize.ts'

describe('reviewHint', () => {
  it('reminds the reader that a job summary is partial, and stays silent for finished tools', () => {
    expect(reviewHint('job_output')).toContain('job_output')
    expect(reviewHint('read')).toBe('')
  })
})
