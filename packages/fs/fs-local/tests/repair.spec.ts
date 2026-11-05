import { describe, expect, it } from 'vitest'
import { applyLiteralEdit } from '../src/fsio.ts'
import { repairEdit } from '../src/repair.ts'

const file = [
  'function total(items) {',
  '  let sum = 0',
  '  for (const item of items) {',
  '    sum += item.price',
  '  }',
  '  return sum',
  '}',
].join('\n')

describe('repairEdit', () => {
  it('matches a block copied with read line numbers and replaces it', () => {
    const old = '3:   for (const item of items) {\n4:     sum += item.price\n5:   }'
    const next = '3:   for (const item of items) {\n4:     sum += item.price * item.qty\n5:   }'
    expect(repairEdit(file, old, next)?.content).toContain('    sum += item.price * item.qty\n  }\n  return sum')
  })

  it('ignores trailing whitespace the model added or dropped', () => {
    const content = 'a  \nb\t\nc'
    expect(repairEdit(content, 'a\nb', 'x\ny')?.content).toBe('x\ny\nc')
  })

  it('moves a block written with the wrong indentation onto the file indentation', () => {
    const old = 'for (const item of items) {\n  sum += item.price\n}'
    const next = 'for (const item of items) {\n  sum += item.price * 2\n  count += 1\n}'
    expect(repairEdit(file, old, next)?.content).toBe([
      'function total(items) {',
      '  let sum = 0',
      '  for (const item of items) {',
      '    sum += item.price * 2',
      '    count += 1',
      '  }',
      '  return sum',
      '}',
    ].join('\n'))
  })

  it('does nothing for a single line, an absent block, a repeated block, or only blank text', () => {
    expect(repairEdit(file, 'let sum = 0', 'let sum = 1')).toBeUndefined()
    expect(repairEdit(file, 'let total = 0\nreturn total', 'x\ny')).toBeUndefined()
    expect(repairEdit('a\nb\na\nb\n', 'a\nb', 'x\ny')).toBeUndefined()
    expect(repairEdit(file, '\n\n', 'x\ny')).toBeUndefined()
  })

  it('does not match a block whose first line only starts like a file line', () => {
    expect(repairEdit(file, 'let sum\n  for (const item of items) {', 'x\ny')).toBeUndefined()
  })
})

describe('applyLiteralEdit recovery', () => {
  it('recovers when the exact text is absent and keeps exact matches untouched', () => {
    expect(applyLiteralEdit(file, '  return sum\n}', 'return 0\n}', false, 'f').content.endsWith('return 0\n}')).toBe(true)
    expect(applyLiteralEdit(file, '    return sum\n}', '    return 0\n}', false, 'f').content.endsWith('\n  return 0\n}')).toBe(true)
    expect(applyLiteralEdit('a\n  b', 'a\nb', 'x\ny', false, 'f')).toEqual({ content: 'x\ny', replacements: 1 })
    expect(applyLiteralEdit('a b a', 'a', 'X', true, 'f').replacements).toBe(2)
  })

  it('still reports a missing block when no unique whole-line match exists', () => {
    expect(() => applyLiteralEdit(file, 'nope\nnothing', 'x', false, 'f')).toThrow(expect.objectContaining({ code: 'FS_EDIT_NOT_FOUND' }))
  })
})
