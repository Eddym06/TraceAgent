import { describe, expect, it } from 'vitest'
import {
  applyHunks,
  findBlock,
  indentOf,
  joinText,
  parsePatch,
  patchPaths,
  reindent,
  replaceText,
  splitText,
} from '../src/patch-text.ts'

describe('splitText and joinText', () => {
  it('round-trips line endings and the final newline', () => {
    for (const text of ['', '\n', 'a', 'a\n', 'a\nb', 'a\r\nb\r\n', '\n\n']) {
      expect(joinText(splitText(text).lines, splitText(text))).toBe(text)
    }
    expect(splitText('a\r\nb')).toEqual({ lines: ['a', 'b'], eol: '\r\n', finalNewline: false })
    expect(joinText([], { eol: '\n', finalNewline: true })).toBe('')
  })
})

describe('indentOf and reindent', () => {
  it('moves a block to a new indentation and keeps its shape', () => {
    expect(indentOf('\t  x')).toBe('\t  ')
    expect(reindent(['a', '  b', '', 'c'], 'a', '    a')).toEqual(['    a', '      b', '', '    c'])
    expect(reindent(['  a', 'b'], '  a', '    a')).toEqual(['    a', '    b'])
    expect(reindent(['a'], '  a', '  b')).toEqual(['a'])
  })
})

describe('findBlock', () => {
  it('finds every non-overlapping match from a start index', () => {
    expect(findBlock(['x', 'x', 'x', 'x'], ['x', 'x'], line => line)).toEqual([0, 2])
    expect(findBlock(['x', 'y', 'x'], ['x'], line => line, 1)).toEqual([2])
  })
})

describe('replaceText', () => {
  it('replaces an exact match, once or everywhere', () => {
    expect(replaceText('a = 1\nb = 1\n', 'a = 1', 'a = 2', false)).toEqual({ text: 'a = 2\nb = 1\n', matches: 1, level: 'exact' })
    expect(replaceText('x x x', 'x', 'y', true)).toEqual({ text: 'y y y', matches: 3, level: 'exact' })
    expect(replaceText('a $& b', '$&', '$$', false).text).toBe('a $$ b')
  })

  it('refuses an ambiguous single replacement', () => {
    expect(() => replaceText('x\nx\n', 'x', 'y', false)).toThrow('matches 2 places')
  })

  it('keeps CRLF files CRLF', () => {
    expect(replaceText('a\r\nb\r\n', 'a\nb', 'c\nd', false).text).toBe('c\r\nd\r\n')
    expect(replaceText('a\nb\n', 'a\r\nb', 'c\r\nd', false).text).toBe('c\nd\n')
  })

  it('falls back to ignoring trailing whitespace', () => {
    const result = replaceText('if (x) {  \n  go()\n}\n', 'if (x) {\n  go()', 'if (y) {\n  stop()', false)
    expect(result).toEqual({ text: 'if (y) {\n  stop()\n}\n', matches: 1, level: 'trailing-whitespace' })
  })

  it('falls back to ignoring indentation and re-indents the replacement', () => {
    const file = 'class A {\n    run() {\n        go()\n    }\n}\n'
    const result = replaceText(file, 'run() {\n    go()\n}', 'run() {\n    stop()\n    go()\n}', false)
    expect(result.level).toBe('indentation')
    expect(result.text).toBe('class A {\n    run() {\n        stop()\n        go()\n    }\n}\n')
  })

  it('replaces every tolerant match or refuses an ambiguous one', () => {
    const file = '  go()\n    go()\n'
    expect(() => replaceText(file, ' go() ', 'stop()', false)).toThrow('when indentation is ignored')
    expect(replaceText(file, ' go() \n', 'stop()', true).text).toBe('  stop()\n    stop()\n')
    expect(() => replaceText('go()  \ngo() \n', 'go()\n', 'x', false)).toThrow('when trailing whitespace is ignored')
  })

  it('says where the first line appears when the rest differs', () => {
    expect(() => replaceText('one\ntwo\nthree\n', 'two\nfour', 'x', false)).toThrow('Its first line appears at line 2')
    expect(() => replaceText('one\n', 'zzz', 'x', false)).toThrow(/^old_string was not found, even ignoring trailing whitespace and indentation\.$/)
    expect(() => replaceText('one\n', '\n\n', 'x', false)).toThrow('was not found')
  })
})

describe('parsePatch', () => {
  it('reads a *** Begin Patch envelope', () => {
    const files = parsePatch([
      '*** Begin Patch',
      '*** Update File: src/a.ts',
      '@@ class A',
      '@@ run() {',
      ' keep',
      '-old',
      '+new',
      '',
      '@@',
      '-x',
      '+y',
      '*** End of File',
      '*** Add File: src/b.ts',
      '+one',
      '',
      '*** Add File: src/empty.ts',
      '*** Delete File: src/c.ts',
      '*** End Patch',
      'ignored',
    ].join('\n'))
    expect(files).toEqual([
      {
        kind: 'update',
        path: 'src/a.ts',
        hunks: [
          { anchors: ['class A', 'run() {'], lines: [{ kind: ' ', text: 'keep' }, { kind: '-', text: 'old' }, { kind: '+', text: 'new' }, { kind: ' ', text: '' }], endOfFile: false },
          { anchors: [], lines: [{ kind: '-', text: 'x' }, { kind: '+', text: 'y' }], endOfFile: true },
        ],
      },
      { kind: 'add', path: 'src/b.ts', content: 'one\n\n' },
      { kind: 'add', path: 'src/empty.ts', content: '' },
      { kind: 'delete', path: 'src/c.ts' },
    ])
  })

  it('reads an envelope update with no @@ line and an end-of-file marker alone', () => {
    expect(parsePatch('*** Update File: a\n-x\n+y\n')).toEqual([
      { kind: 'update', path: 'a', hunks: [{ anchors: [], lines: [{ kind: '-', text: 'x' }, { kind: '+', text: 'y' }], endOfFile: false }] },
    ])
    expect(parsePatch('*** Update File: a\n*** End of File\n')).toEqual([{ kind: 'update', path: 'a', hunks: [] }])
  })

  it('rejects malformed envelopes', () => {
    expect(() => parsePatch('*** Begin Patch\n*** Update File: a\n*** Move to: b\n')).toThrow('Move to')
    expect(() => parsePatch('*** Begin Patch\n*** Add File: a\nno plus\n')).toThrow('must start with "+"')
    expect(() => parsePatch('*** Begin Patch\n\nstray\n')).toThrow('expected "*** Update File:"')
    expect(() => parsePatch('*** Update File: a\n@@\n?bad\n')).toThrow('a hunk line must start')
    expect(() => parsePatch('*** Begin Patch\n*** End Patch\n')).toThrow('no file found')
  })

  it('reads a unified diff by its hunk counts', () => {
    const files = parsePatch([
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts\t2024-01-01',
      '+++ b/src/a.ts',
      '@@ -3,3 +3,3 @@ function run',
      ' keep',
      '--- a removed line that looks like a header',
      '+++ an added line that looks like a header',
      '',
      '\\ No newline at end of file',
      '@@ -9 +9 @@',
      '-x',
      '+y',
      '--- /dev/null',
      '+++ b/new.ts',
      '@@ -0,0 +1,2 @@',
      '+one',
      '+two',
      '--- a/gone.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bye',
      '--- /dev/null',
      '+++ b/blank.ts',
    ].join('\r\n'))
    expect(files).toEqual([
      {
        kind: 'update',
        path: 'src/a.ts',
        hunks: [
          {
            anchors: [],
            oldStart: 3,
            endOfFile: false,
            lines: [
              { kind: ' ', text: 'keep' },
              { kind: '-', text: '-- a removed line that looks like a header' },
              { kind: '+', text: '++ an added line that looks like a header' },
              { kind: ' ', text: '' },
            ],
          },
          { anchors: [], oldStart: 9, endOfFile: false, lines: [{ kind: '-', text: 'x' }, { kind: '+', text: 'y' }] },
        ],
      },
      { kind: 'add', path: 'new.ts', content: 'one\ntwo\n' },
      { kind: 'delete', path: 'gone.ts' },
      { kind: 'add', path: 'blank.ts', content: '' },
    ])
  })

  it('skips no-newline markers inside a hunk and reads a diff that ends right after one', () => {
    expect(parsePatch('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+y')).toEqual([
      { kind: 'update', path: 'x', hunks: [{ anchors: [], oldStart: 1, endOfFile: false, lines: [{ kind: '-', text: 'x' }, { kind: '+', text: 'y' }] }] },
    ])
  })

  it('rejects malformed unified diffs', () => {
    expect(() => parsePatch('--- a/x\n+++ b/x\n@@ bad @@\n')).toThrow('malformed hunk header')
    expect(() => parsePatch('--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n x\n')).toThrow('ends before the line counts')
    expect(() => parsePatch('--- a/x\n+++ b/x\n@@ -1 +1 @@\n?x\n')).toThrow('a hunk line must start')
    expect(() => parsePatch('--- a/x\n+++ b/y\n')).toThrow('renaming x to y')
    expect(() => parsePatch('just words')).toThrow('no file found')
    expect(() => parsePatch('x\n--- a/only')).toThrow('no file found')
    expect(() => parsePatch('--- /dev/null\n+++ /dev/null\n')).toThrow('no file found')
  })
})

describe('applyHunks', () => {
  const hunk = (lines: string[], extra: Partial<{ anchors: string[]; oldStart: number; endOfFile: boolean }> = {}) => ({
    anchors: extra.anchors ?? [],
    endOfFile: extra.endOfFile ?? false,
    ...extra.oldStart === undefined ? {} : { oldStart: extra.oldStart },
    lines: lines.map(line => ({ kind: line[0] as ' ' | '-' | '+', text: line.slice(1) })),
  })

  it('applies hunks in order, nearest the line a diff names', () => {
    const text = 'a\nx\nb\nx\nc\n'
    expect(applyHunks(text, [hunk(['-x', '+y'], { oldStart: 4 })]).text).toBe('a\nx\nb\ny\nc\n')
    expect(applyHunks(text, [hunk(['-x', '+y']), hunk(['-x', '+z'])]).text).toBe('a\ny\nb\nz\nc\n')
    expect(applyHunks(text, [hunk(['-x', '+y'], { oldStart: 2 })]).text).toBe('a\ny\nb\nx\nc\n')
  })

  it('follows anchors, and falls back from an exact line to one that contains the anchor', () => {
    const text = 'class A {\n  run() {\n    go()\n  }\n}\nclass B {\n  run() {\n    go()\n  }\n}\n'
    const result = applyHunks(text, [hunk(['-    go()', '+    stop()'], { anchors: ['class B {', 'run()'] })])
    expect(result.text).toBe('class A {\n  run() {\n    go()\n  }\n}\nclass B {\n  run() {\n    stop()\n  }\n}\n')
    expect(() => applyHunks(text, [hunk(['-x'], { anchors: ['missing'] })])).toThrow('hunk 1 of 1 did not apply: its anchor "missing" was not found')
  })

  it('inserts pure additions after anchors, after the named line, or at the end', () => {
    expect(applyHunks('a\nb\n', [hunk(['+x'], { anchors: ['a'] })]).text).toBe('a\nx\nb\n')
    expect(applyHunks('a\nb\n', [hunk(['+x'], { oldStart: 1 })]).text).toBe('a\nx\nb\n')
    expect(applyHunks('a\nb\n', [hunk(['+x'])]).text).toBe('a\nb\nx\n')
    expect(applyHunks('a\nb\n', [hunk(['+x'], { oldStart: 1, endOfFile: true })]).text).toBe('a\nb\nx\n')
    expect(applyHunks('', [hunk(['+x'])]).text).toBe('x\n')
  })

  it('requires an end-of-file hunk to end at the end', () => {
    expect(applyHunks('x\ny\nx\n', [hunk(['-x', '+z'], { endOfFile: true })]).text).toBe('x\ny\nz\n')
  })

  it('tolerates whitespace and re-indents for an indentation match', () => {
    const result = applyHunks('if (a) {\n        go()  \n}\n', [hunk([' if (a) {', '-  go()', '+  stop()'])])
    expect(result.level).toBe('indentation')
    expect(result.text).toBe('if (a) {\n        stop()\n}\n')
    expect(applyHunks('x  \ny\n', [hunk(['-x', '+z']), hunk(['-y', '+w'])]).level).toBe('trailing-whitespace')
    expect(applyHunks('  x  \ny \n', [hunk(['-  x', '+z']), hunk(['-y', '+w'])]).level).toBe('trailing-whitespace')
  })

  it('names the hunk that does not apply and where its first line is', () => {
    expect(() => applyHunks('a\nb\n', [hunk(['-a', '+c']), hunk([' a', '-q'])])).toThrow(/hunk 2 of 2 did not apply: its lines were not found/)
    expect(() => applyHunks('a\nb\n', [hunk([' a', '-q'])])).toThrow('Its first line appears at line 1')
  })
})

describe('patchPaths', () => {
  it('names every file an applied call touches', () => {
    expect(patchPaths({
      operations: [
        { op: 'replace', file_path: 'a.ts' },
        { op: 'diff', patch: '*** Update File: b.ts\n-x\n+y\n*** Add File: a.ts\n+z\n' },
        { op: 'diff', patch: 'nothing here' },
        { op: 'diff', patch: 3 },
        { op: 'create', file_path: '' },
        null,
      ],
    })).toEqual(['a.ts', 'b.ts'])
  })

  it('names nothing for a preview or malformed arguments', () => {
    expect(patchPaths({ preview: true, operations: [{ file_path: 'a.ts' }] })).toEqual([])
    expect(patchPaths({ operations: 'x' })).toEqual([])
    expect(patchPaths(null)).toEqual([])
  })
})
