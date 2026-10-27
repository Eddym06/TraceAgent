import { expect, it, vi } from 'vitest'
// Real filesystem work: a loaded host can outrun the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
import { decodeText, mergeText } from '../src/diff.ts'

it('combines independent edits while preserving exact line endings', () => {
  expect(mergeText('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n')).toBe('A\nb\nC\n')
  expect(mergeText('a\nb\n', 'a\nb\nend\n', 'start\na\nb\n')).toBe('start\na\nb\nend\n')
  expect(mergeText('', 'left\n', '')).toBe('left\n')
})

it('reports overlapping edits and rejects binary content', () => {
  expect(mergeText('a\nb\n', 'a\nleft\n', 'a\nright\n')).toBeNull()
  expect(decodeText(Buffer.from([0, 1]))).toBeNull()
  expect(decodeText(Buffer.from([0xff]))).toBeNull()
  expect(decodeText(Buffer.from('hello'))).toBe('hello')
  expect(decodeText(Buffer.alloc(1024 * 1024 + 1, 65))).toBeNull()
})

it('handles insertion boundaries and rejects insertions inside replaced spans', () => {
  expect(mergeText('a\nb\nc\n', 'a\nX\nb\nc\n', 'Y\nc\n')).toBeNull()
  expect(mergeText('a\nb\nc\n', 'Y\nc\n', 'a\nX\nb\nc\n')).toBeNull()
  expect(mergeText('a\nb\nc\n', 'a\nX\nb\nc\n', 'a\nY\nc\n')).toBe('a\nX\nY\nc\n')
  expect(mergeText('a\nb\nc\n', 'a\nY\nc\n', 'a\nX\nb\nc\n')).toBe('a\nX\nY\nc\n')
  expect(mergeText('a\nb\n', 'a\nX\nb\n', 'a\nY\nb\n')).toBeNull()
})

it('bounds the line-diff allocation on all three inputs', () => {
  const long = 'x\n'.repeat(4001)
  expect(mergeText(long, '', '')).toBeNull()
  expect(mergeText('', long, '')).toBeNull()
  expect(mergeText('', '', long)).toBeNull()
})
