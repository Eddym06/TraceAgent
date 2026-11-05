import { describe, expect, it } from 'vitest'
import { changedLines, collectPaths, formatReport, syntaxIssues } from '../src/index.ts'
import { inRegion } from '../src/check.ts'

describe('collectPaths', () => {
  it('reads file_path and edits[].file_path, without duplicates', () => {
    expect(collectPaths({ file_path: 'a.ts' })).toEqual(['a.ts'])
    expect(collectPaths({ edits: [{ file_path: 'x' }, { file_path: 'y' }, { file_path: 'x' }, null, {}] })).toEqual(['x', 'y'])
    expect(collectPaths({ edits: [{ file_path: 'x' }], preview: true })).toEqual([])
    expect(collectPaths(undefined)).toEqual([])
    expect(collectPaths({ file_path: '' })).toEqual([])
  })
})

describe('changedLines and inRegion', () => {
  it('spans from the first to the last differing line', () => {
    expect(changedLines('a\nb\nc\nd\n', 'a\nB\nc\nD\n')).toEqual({ from: 2, to: 4 })
    expect(changedLines('', 'a\nb\n')).toEqual({ from: 1, to: 2 })
    expect(changedLines('a\nb\n', 'a\nb\n')).toEqual({ from: 4, to: 3 })
  })

  it('applies a margin on both sides and tolerates an empty span', () => {
    expect(inRegion({ from: 10, to: 12 }, 7, 3)).toBe(true)
    expect(inRegion({ from: 10, to: 12 }, 6, 3)).toBe(false)
    expect(inRegion({ from: 10, to: 12 }, 15, 3)).toBe(true)
    expect(inRegion({ from: 10, to: 12 }, 16, 3)).toBe(false)
    expect(inRegion({ from: 10, to: 9 }, 10, 0)).toBe(true)
  })
})

describe('syntaxIssues', () => {
  it('locates a script syntax error', async () => {
    const issues = await syntaxIssues('/w/a.ts', 'const a = 1\nconst b = (\n')
    expect(issues.length).toBeGreaterThan(0)
    expect(issues[0]?.line).toBeGreaterThanOrEqual(2)
    expect(issues[0]?.message).toMatch(/^syntax: /)
  })

  it('accepts valid TSX and rejects broken JSON with a position', async () => {
    expect(await syntaxIssues('/w/a.tsx', 'export const A = () => <div className="x">hi</div>\n')).toEqual([])
    const json = await syntaxIssues('/w/a.json', '{\n  "a": 1,\n  oops\n}')
    expect(json[0]?.line).toBe(3)
    expect(json[0]?.message).toMatch(/^invalid JSON/)
  })

  it('skips file types without a parser and JSON dialects that allow comments', async () => {
    expect(await syntaxIssues('/w/a.py', 'def (')).toEqual([])
    expect(await syntaxIssues('/w/tsconfig.base.json', '{ // c\n}')).toEqual([])
    expect(await syntaxIssues('/w/.vscode/settings.json', '{ // c\n}')).toEqual([])
    expect(await syntaxIssues('/w/x.jsonc', '{ // c\n}')).toEqual([])
  })
})

describe('formatReport', () => {
  it('groups by file, bounds the list, and counts the rest', () => {
    const issues = [
      { path: '/w/a.ts', line: 1, column: 2, message: 'one' },
      { path: '/w/a.ts', line: 3, column: 4, message: 'two' },
      { path: '/w/b.ts', line: 5, column: 6, message: 'three' },
    ]
    expect(formatReport(issues, 2)).toBe([
      'Your edits introduced errors that were not in these files before. Fix them before finishing:',
      '/w/a.ts',
      '  1:2 one',
      '  3:4 two',
      '(1 more not shown)',
    ].join('\n'))
  })
})
