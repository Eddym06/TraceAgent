import { describe, expect, it } from 'vitest'
import { reviewRows, swipeVerdict } from '../src/client/chat/mobile-review.ts'

describe('reviewRows', () => {
  it('draws removed lines then added lines per hunk and drops the phantom trailing line', () => {
    expect(reviewRows([{ path: 'a', oldText: 'x\ny\n', newText: 'z\n' }], 10)).toEqual([
      { kind: 'del', text: 'x' },
      { kind: 'del', text: 'y' },
      { kind: 'add', text: 'z' },
    ])
  })

  it('treats a new file as added lines only and an empty side as nothing', () => {
    expect(reviewRows([{ path: 'a', oldText: null, newText: 'one\ntwo' }], 10)).toEqual([
      { kind: 'add', text: 'one' },
      { kind: 'add', text: 'two' },
    ])
    expect(reviewRows([{ path: 'a', oldText: 'gone', newText: '' }], 10)).toEqual([{ kind: 'del', text: 'gone' }])
  })

  it('caps each side and names how many lines were folded', () => {
    expect(reviewRows([{ path: 'a', oldText: null, newText: '1\n2\n3\n4' }], 2)).toEqual([
      { kind: 'add', text: '1' },
      { kind: 'add', text: '2' },
      { kind: 'gap', text: '', hidden: 2 },
    ])
  })

  it('concatenates several hunks in order and returns nothing for none', () => {
    expect(reviewRows([
      { path: 'a', oldText: 'a', newText: 'b' },
      { path: 'a', oldText: 'c', newText: 'd' },
    ], 5).map(row => row.text)).toEqual(['a', 'b', 'c', 'd'])
    expect(reviewRows([], 5)).toEqual([])
  })
})

describe('swipeVerdict', () => {
  it('keeps on a long rightward drag and undoes on a long leftward one', () => {
    expect(swipeVerdict(120, 300)).toBe('keep')
    expect(swipeVerdict(-120, 300)).toBe('undo')
  })

  it('springs back below the threshold, which grows with the card width but never drops under 90px', () => {
    expect(swipeVerdict(89, 100)).toBeUndefined()
    expect(swipeVerdict(-89, 100)).toBeUndefined()
    expect(swipeVerdict(100, 500)).toBeUndefined()
    expect(swipeVerdict(141, 500)).toBe('keep')
  })
})
