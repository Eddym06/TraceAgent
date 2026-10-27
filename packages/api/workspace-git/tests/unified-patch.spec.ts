import { describe, expect, it } from 'vitest'
import { MAX_PATCH_CELLS, MAX_PATCH_LINES, unifiedPatch } from '../src/unified-patch.ts'

describe('unifiedPatch', () => {
  it('renders nothing when the two sides hold the same lines', () => {
    expect(unifiedPatch('same.txt', 'a\nb\n', 'a\nb\n')).toBe('')
    expect(unifiedPatch('nothing.txt', undefined, undefined)).toBe('')
  })

  it('names /dev/null for the side that does not exist', () => {
    expect(unifiedPatch('new.txt', undefined, 'a\n')).toBe([
      'diff --git a/new.txt b/new.txt',
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1,1 @@',
      '+a',
      '',
    ].join('\n'))
    expect(unifiedPatch('old.txt', 'a\n', undefined)).toBe([
      'diff --git a/old.txt b/old.txt',
      '--- a/old.txt',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-a',
      '',
    ].join('\n'))
  })

  it('treats a last line without a newline as one line', () => {
    expect(unifiedPatch('tail.txt', 'a\nb', 'a\nc')).toBe([
      'diff --git a/tail.txt b/tail.txt',
      '--- a/tail.txt',
      '+++ b/tail.txt',
      '@@ -1,2 +1,2 @@',
      ' a',
      '-b',
      '+c',
      '',
    ].join('\n'))
  })

  it('separates changes further apart than the context with two hunks', () => {
    const before = ['h1', 'x1', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'h2'].map(line => `${line}\n`).join('')
    const after = before.replace('x1', 'y1').replace('h2', 'x2')
    const patch = unifiedPatch('two.txt', before, after) ?? ''
    // The first change carries three lines of context after it; the second
    // carries the last three of the file, so the gap is not covered twice.
    expect(patch.split('\n').filter(line => line.startsWith('@@'))).toEqual([
      '@@ -1,5 +1,5 @@',
      '@@ -7,4 +7,4 @@',
    ])
  })

  it('merges changes inside twice the context into one hunk', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(line => `${line}\n`).join('')
    const after = before.replace('a\n', 'A\n').replace('g\n', 'G\n')
    const patch = unifiedPatch('merged.txt', before, after) ?? ''
    expect(patch.split('\n').filter(line => line.startsWith('@@'))).toEqual(['@@ -1,10 +1,10 @@'])
  })

  it('refuses a side past the line cap', () => {
    const huge = Array.from({ length: MAX_PATCH_LINES + 1 }, (_unused, index) => `line ${String(index)}\n`).join('')
    expect(unifiedPatch('huge.txt', huge, 'one line\n')).toBeUndefined()
  })

  it('refuses a middle past the alignment cell cap', () => {
    const side = (tag: string): string =>
      Array.from({ length: 1200 }, (_unused, index) => `${tag} ${String(index)}\n`).join('')
    expect(MAX_PATCH_LINES).toBeGreaterThan(1200)
    expect(1200 * 1200).toBeGreaterThan(MAX_PATCH_CELLS)
    expect(unifiedPatch('wide.txt', side('before'), side('after'))).toBeUndefined()
  })

  it('keeps the whole file around a distant pair of edits when the context is large', () => {
    const before = Array.from({ length: 30 }, (_, i) => `line ${String(i + 1)}`)
    const after = [...before]
    after[1] = 'changed 2'
    after[27] = 'changed 28'
    const patch = unifiedPatch('far.txt', `${before.join('\n')}\n`, `${after.join('\n')}\n`, 1_000_000) ?? ''
    expect(patch.match(/^@@/gm)).toHaveLength(1)
    const body = patch.split('\n').slice(4)
    expect(body.filter(line => line.startsWith(' '))).toHaveLength(28)
    expect(body).toContain('-line 2')
    expect(body).toContain('+changed 28')
    // The default still splits distant edits into separate hunks.
    expect((unifiedPatch('far.txt', `${before.join('\n')}\n`, `${after.join('\n')}\n`) ?? '').match(/^@@/gm)).toHaveLength(2)
  })
})
