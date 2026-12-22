import { describe, expect, it } from 'vitest'
import { parseProfileUpdates } from '../src/learner.ts'

describe('profile learning output', () => {
  it('keeps known dimensions with text, ignoring surrounding prose', () => {
    expect(parseProfileUpdates('Sure:\n```json\n{"name":"Marta","technical_level":"none","shoe_size":"38","likes":"  ","role":3}\n```'))
      .toEqual([['name', 'Marta'], ['technical_level', 'none']])
  })

  it('learns nothing from output that is not a JSON object', () => {
    expect(parseProfileUpdates('nothing new')).toEqual([])
    expect(parseProfileUpdates('{broken')).toEqual([])
    expect(parseProfileUpdates('{"name": }')).toEqual([])
    expect(parseProfileUpdates('{}')).toEqual([])
  })
})
