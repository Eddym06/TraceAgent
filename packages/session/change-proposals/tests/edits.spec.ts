import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeFiles, isEnvironmentFile, planEdits, projectPath, ProposalEditError } from '../src/edits.ts'
import type { FileChange, ProposalEdit } from '../src/edits.ts'

const ROOT = resolve('/work/shop')

function plan(files: Record<string, string>, edits: ProposalEdit[], start = new Map<string, FileChange>()) {
  return planEdits(ROOT, edits, start, path => Promise.resolve(files[path] ?? null))
}

describe('planEdits', () => {
  it('works out the content before and after every kind of edit', async () => {
    const files = await plan({ 'src/a.css': 'color: blue;\n', 'old.txt': 'gone' }, [
      { path: 'src/a.css', oldText: 'blue', newText: 'green' },
      { path: resolve(ROOT, 'src/b.css'), content: 'b' },
      { path: './old.txt', delete: true },
    ])
    expect(Object.fromEntries(files)).toEqual({
      'src/a.css': { before: 'color: blue;\n', after: 'color: green;\n' },
      'src/b.css': { before: null, after: 'b' },
      'old.txt': { before: 'gone', after: null },
    })
    expect(describeFiles(files)).toEqual([
      { path: 'old.txt', kind: 'deleted' }, { path: 'src/a.css', kind: 'modified' }, { path: 'src/b.css', kind: 'added' },
    ])
  })

  it('applies later edits to the text the earlier ones left', async () => {
    const files = await plan({ a: 'one two two' }, [
      { path: 'a', oldText: 'one', newText: 'two' },
      { path: 'a', oldText: 'two', newText: '3', replaceAll: true },
    ])
    expect(files.get('a')).toEqual({ before: 'one two two', after: '3 3 3' })
  })

  it('builds on an earlier proposal and still compares with the project', async () => {
    const files = await plan({}, [{ path: 'a', oldText: 'green', newText: 'red' }], new Map([
      ['a', { before: 'blue', after: 'green' }], ['b', { before: null, after: 'new' }],
    ]))
    expect(Object.fromEntries(files)).toEqual({ a: { before: 'blue', after: 'red' }, b: { before: null, after: 'new' } })
  })

  it('leaves out a file that ends as it was, and refuses edits that change nothing', async () => {
    const back = [{ path: 'a', oldText: 'x', newText: 'y' }, { path: 'a', oldText: 'y', newText: 'x' }]
    expect([...(await plan({ a: 'x', b: '1' }, [...back, { path: 'b', content: '2' }])).keys()]).toEqual(['b'])
    await expect(plan({ a: 'x' }, back)).rejects.toThrow('the edits leave every file as it is')
  })

  it('keeps Windows line endings, and leaves a file with mixed ones alone', async () => {
    const edit = { path: 'a', oldText: 'one\ntwo', newText: 'one\nhalf\ntwo' }
    expect((await plan({ a: 'one\r\ntwo\r\n' }, [edit])).get('a')?.after).toBe('one\r\nhalf\r\ntwo\r\n')
    expect((await plan({ a: 'one\ntwo\r\n' }, [edit])).get('a')?.after).toBe('one\nhalf\ntwo\r\n')
    expect((await plan({ a: 'x\r\n' }, [{ path: 'a', content: 'y\nz\n' }])).get('a')?.after).toBe('y\r\nz\r\n')
  })

  it.each<[string, ProposalEdit, string]>([
    ['nothing to do', { path: 'a' }, 'give either old_string'],
    ['two forms at once', { path: 'a', content: 'x', delete: true }, 'give either old_string'],
    ['half a replacement', { path: 'a', oldText: 'x' }, 'go together'],
    ['a new text without the old one', { path: 'a', newText: 'x' }, 'go together'],
    ['an empty old text', { path: 'a', oldText: '', newText: 'x' }, 'go together'],
    ['a text that is not there', { path: 'a', oldText: 'zzz', newText: 'x' }, 'was not found'],
    ['a text that is there twice', { path: 'a', oldText: 'x', newText: 'y' }, 'appears 2 times'],
    ['a replacement in a missing file', { path: 'n', oldText: 'x', newText: 'y' }, 'does not exist; give its content'],
    ['deleting a missing file', { path: 'n', delete: true }, 'cannot be deleted'],
    ['a path outside the project', { path: '../other/a', content: 'x' }, 'outside the project'],
    ['the project itself', { path: '.', content: 'x' }, 'needs the path of a file'],
    ['a dependency', { path: 'node_modules/react/index.js', content: 'x' }, 'not a source file'],
    ['the repository folder', { path: 'app/.GIT/config', content: 'x' }, 'not a source file'],
    ['private settings', { path: 'app/.env.local', content: 'x' }, 'private settings'],
  ])('refuses %s', async (_case, edit, message) => {
    const work = plan({ a: 'x x' }, [edit])
    await expect(work).rejects.toThrow(message)
    await expect(work).rejects.toBeInstanceOf(ProposalEditError)
  })
})

describe('paths', () => {
  it('tells private settings from templates', () => {
    expect(['.env', '.env.local', '.ENV.Production'].every(isEnvironmentFile)).toBe(true)
    expect(['.env.example', '.env.local.sample', '.envrc', 'env', 'x.env'].some(isEnvironmentFile)).toBe(false)
  })

  it('names files relative to the project, whatever form they come in', () => {
    expect(projectPath(ROOT, '.')).toBe('')
    expect(projectPath(ROOT, resolve(ROOT, 'src/a.ts'))).toBe('src/a.ts')
    expect(projectPath(ROOT, '..hidden/a')).toBe('..hidden/a')
  })
})
