/** Failure lines stay verbatim beside a summary, so a model with a small output budget cannot drop any of them. */

import { describe, expect, it } from 'vitest'
import { failureLines } from '../src/failures.ts'

describe('failureLines', () => {
  it('lists each failure line in order with its line number in the full output', () => {
    const output = ['ok 1', 'ok 2', '[ERROR] E1 in a.ts:3', 'ok 3', 'FAIL suite > case', 'ok 4'].join('\n')

    expect(failureLines(output, 1000)).toEqual({
      text: 'L3: [ERROR] E1 in a.ts:3\nL5: FAIL suite > case', shown: 2, total: 2,
    })
  })

  it('finds Spanish failure words and ignores lines without one', () => {
    expect(failureLines('todo bien\nla prueba falló\nexcepción no controlada\nsigue', 1000).text)
      .toBe('L2: la prueba falló\nL3: excepción no controlada')
    expect(failureLines('todo bien\nsigue', 1000)).toEqual({ text: '', shown: 0, total: 0 })
  })

  it('folds a run of identical failure lines into one entry', () => {
    expect(failureLines('a\nerror: disk\nerror: disk\nerror: disk\nb', 1000).text).toBe('L2: error: disk (3x)')
  })

  it('keeps as many whole entries as the budget holds and reports the total', () => {
    const output = Array.from({ length: 60 }, (_, step) => `[ERROR] E${String(step)} in file${String(step)}.ts`).join('\n')
    const small = failureLines(output, 200)

    expect(small.total).toBe(60)
    expect(small.shown).toBeLessThan(60)
    expect(small.text.length).toBeLessThanOrEqual(200)
    expect(small.text.split('\n')).toHaveLength(small.shown)
    expect(failureLines(output, 100_000)).toMatchObject({ shown: 60, total: 60 })
  })

  it('returns nothing when the budget is zero, and shortens a very long line', () => {
    expect(failureLines('error here', 0).text).toBe('')
    expect(failureLines(`error ${'x'.repeat(1000)}`, 5000).text.length).toBeLessThan(400)
  })
})
