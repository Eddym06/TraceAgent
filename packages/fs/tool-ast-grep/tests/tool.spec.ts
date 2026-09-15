import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as AstGrep from '@deepseek-ai/dsh-tool-ast-grep'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

/** One ast-grep `--json=stream` record, matching the CLI's emitted field set. */
function record(file: string, line: number, column: number, text: string, binding?: string): string {
  return JSON.stringify({
    text,
    range: {
      byteOffset: { start: 0, end: text.length },
      start: { line, column },
      end: { line, column: column + text.length },
    },
    file,
    lines: text,
    charCount: { leading: column, trailing: 0 },
    language: 'TypeScript',
    metaVariables: {
      single: binding === undefined ? {} : { URL: { text: binding, range: {} } },
      multi: {},
      transformed: {},
    },
  })
}

describe('ast_search stream parsing', () => {
  it('relativizes POSIX and Windows paths from the workspace root', () => {
    const posix = AstGrep.parseAstStream(record('/ws/src/a.ts', 0, 15, 'fetch(url)', 'url'), '/ws')
    expect(posix).toHaveLength(1)
    expect(posix[0]).toMatchObject({
      path: 'src/a.ts',
      // ast-grep's JSON stream reports zero-based lines and columns; the model reads one-based positions.
      line: 1,
      column: 16,
      endLine: 1,
      endColumn: 26,
      text: 'fetch(url)',
      metaVariables: 'URL=url',
    })

    const windows = AstGrep.parseAstStream(record('C:\\ws\\src\\a.ts', 3, 0, 'f()'), 'C:\\ws')
    expect(windows[0]).toMatchObject({ path: 'src/a.ts', line: 4, column: 1, endColumn: 4 })
  })

  it('sorts matches by path then position and ignores blank lines', () => {
    const stream = [
      record('/ws/b.ts', 8, 2, 'beta()'),
      '',
      record('/ws/a.ts', 4, 0, 'alpha()'),
      record('/ws/a.ts', 0, 0, 'first()'),
    ].join('\n')
    const matches = AstGrep.parseAstStream(stream, '/ws')
    expect(matches.map(match => `${match.path}:${String(match.line)}`))
      .toEqual(['a.ts:1', 'a.ts:5', 'b.ts:9'])
  })

  it('returns no matches for an empty stream', () => {
    expect(AstGrep.parseAstStream('', '/ws')).toEqual([])
  })

  it('rejects malformed stream records instead of silently dropping results', () => {
    expect(() => AstGrep.parseAstStream('not json', '/ws')).toThrow(/malformed JSON/)
    expect(() => AstGrep.parseAstStream('[1,2]', '/ws')).toThrow(/non-object record/)
    expect(() => AstGrep.parseAstStream('{"text":"x"}', '/ws')).toThrow(/without a range/)
  })

  it('caps matches and reports the omitted count', () => {
    const matches = AstGrep.parseAstStream([
      record('/ws/a.ts', 1, 0, 'one()'),
      record('/ws/a.ts', 2, 0, 'two()'),
      record('/ws/b.ts', 3, 0, 'three()'),
    ].join('\n'), '/ws')
    const bounded = AstGrep.boundMatches(matches, 2)
    expect(bounded.matches).toHaveLength(2)
    expect(bounded.fileCount).toBe(1)
    expect(bounded.omitted).toBe(1)
  })

  it('renders matches, bindings, and the no-match line', () => {
    const value = AstGrep.boundMatches(AstGrep.parseAstStream(
      record('/ws/a.ts', 0, 15, 'fetch(url)', 'url'),
      '/ws',
    ), 10)
    expect(AstGrep.formatSearch(value, 'fetch($URL)'))
      .toBe('1 match in 1 file\na.ts:1:16  fetch(url)  (URL=url)')
    expect(AstGrep.formatSearch({ matches: [], fileCount: 0, omitted: 0 }, 'nope()'))
      .toBe('No structural matches for nope().')
  })

  it('reports omitted matches in the rendered summary', () => {
    const value = AstGrep.boundMatches(AstGrep.parseAstStream([
      record('/ws/a.ts', 0, 0, 'one()'),
      record('/ws/a.ts', 1, 0, 'two()'),
    ].join('\n'), '/ws'), 1)
    expect(AstGrep.formatSearch(value, 'x()')).toContain('… 1 more match omitted.')
  })
})

/** Mount the real filesystem, subprocess, and prompt stack around the search tool. */
async function setup(root: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(AstGrep)
  return ctx
}

async function search(ctx: Context, paths: string[]): Promise<Awaited<ReturnType<Context['tools']['execute']>>> {
  return ctx.tools.execute({
    callId: ToolCallId('ast-search'),
    name: 'ast_search',
    arguments: { pattern: 'fetch($URL)', lang: 'typescript', paths },
    signal: new AbortController().signal,
  })
}

describe('ast_search tool', () => {
  it('returns structured matches and ignores the same text inside a comment', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ast-grep-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), '// fetch(url)\nconst result = fetch(url)\n')
    const ctx = await setup(root)

    const result = await search(ctx, ['sample.ts'])

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ fileCount: 1, omitted: 0 })
    const matches = (result.value as { matches: { path: string; line: number; column: number; text: string; metaVariables: string }[] }).matches
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({
      path: 'sample.ts',
      line: 2,
      column: 16,
      text: 'fetch(url)',
      metaVariables: 'URL=url',
    })
    // The read-only guarantee: the file is untouched.
    await expect(readFile(join(root, 'sample.ts'), 'utf8'))
      .resolves.toBe('// fetch(url)\nconst result = fetch(url)\n')
  })

  it('rejects a path outside the workspace before spawning the binary', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ast-grep-'))
    const outside = await mkdtemp(join(tmpdir(), 'dsh-ast-outside-'))
    roots.push(root, outside)
    await writeFile(join(outside, 'other.ts'), 'fetch(url)\n')
    const ctx = await setup(root)

    const result = await search(ctx, [join(outside, 'other.ts')])

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/outside the workspace/)
  })

  it('rejects an absent path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ast-grep-'))
    roots.push(root)
    const ctx = await setup(root)

    const result = await search(ctx, ['missing.ts'])

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/does not exist/)
  })

  it('returns an empty success result when the pattern matches nothing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ast-grep-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const value = 1\n')
    const ctx = await setup(root)

    const result = await ctx.tools.execute({
      callId: ToolCallId('ast-empty'),
      name: 'ast_search',
      arguments: { pattern: 'fetch($URL)', lang: 'typescript', paths: ['sample.ts'] },
      signal: new AbortController().signal,
    })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ matches: [], fileCount: 0, omitted: 0 })
  })
})

