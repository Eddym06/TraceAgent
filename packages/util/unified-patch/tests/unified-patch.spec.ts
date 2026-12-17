import { describe, expect, it } from 'vitest'
import { boundedPatch, DEFAULT_PREVIEW_LINES, MAX_PATCH_CELLS, MAX_PATCH_LINES, unifiedPatch } from '@eddym06/traceagent-util-unified-patch'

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

describe('boundedPatch', () => {
  it('prints nothing when no file changed', () => {
    expect(boundedPatch([])).toBe('')
    expect(boundedPatch([{ path: 'same.txt', before: 'a\n', after: 'a\n' }])).toBe('')
  })

  it('prints each changed file in the caller order without a trailing newline', () => {
    const text = boundedPatch([
      { path: 'b.txt', before: 'one\n', after: 'two\n' },
      { path: 'a.txt', before: 'x\n', after: 'y\n' },
    ])
    expect(text).toBe([
      'diff --git a/b.txt b/b.txt',
      '--- a/b.txt',
      '+++ b/b.txt',
      '@@ -1,1 +1,1 @@',
      '-one',
      '+two',
      'diff --git a/a.txt b/a.txt',
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1,1 +1,1 @@',
      '-x',
      '+y',
    ].join('\n'))
  })

  it('drops whole lines past the budget and counts them', () => {
    const files = [
      { path: 'b.txt', before: 'one\n', after: 'two\n' },
      { path: 'a.txt', before: 'x\n', after: 'y\n' },
    ]
    const text = boundedPatch(files, 8)
    const lines = text.split('\n')
    expect(lines).toHaveLength(9)
    expect(lines.slice(6, 8)).toEqual(['diff --git a/a.txt b/a.txt', '--- a/a.txt'])
    expect(lines.at(-1)).toBe('… 4 more diff lines omitted.')
    expect(boundedPatch(files, 11).split('\n').at(-1)).toBe('… 1 more diff line omitted.')
  })

  it('prints only the omission note for a non-positive budget', () => {
    expect(boundedPatch([{ path: 'a.txt', before: 'x\n', after: 'y\n' }], -3)).toBe('… 6 more diff lines omitted.')
  })

  it('names a file too large to compare instead of guessing', () => {
    const huge = `${Array.from({ length: MAX_PATCH_LINES + 1 }, (_, index) => `line ${String(index)}`).join('\n')}\n`
    expect(boundedPatch([
      { path: 'huge.txt', before: huge, after: 'one line\n' },
      { path: 'a.txt', before: 'x\n', after: 'y\n' },
    ], 4)).toBe([
      'diff --git a/a.txt b/a.txt',
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1,1 +1,1 @@',
      '… 2 more diff lines omitted.',
      '(no diff for huge.txt: the file is too large to compare)',
    ].join('\n'))
  })

  it('defaults to a bounded preview budget', () => {
    const before = `${Array.from({ length: 400 }, (_, index) => `old ${String(index)}`).join('\n')}\n`
    const after = `${Array.from({ length: 400 }, (_, index) => `new ${String(index)}`).join('\n')}\n`
    const lines = boundedPatch([{ path: 'all.txt', before, after }]).split('\n')
    expect(lines).toHaveLength(DEFAULT_PREVIEW_LINES + 1)
    expect(lines.at(-1)).toBe(`… ${String(4 + 800 - DEFAULT_PREVIEW_LINES)} more diff lines omitted.`)
  })
})
