import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import EditValidation from '@eddym06/traceagent-edit-validation'
import * as AstGrep from '@eddym06/traceagent-tool-ast-grep'
import { ToolCallId } from '@eddym06/traceagent-llm'

const roots: string[] = []

afterEach(async () => {
  // Windows holds directory handles briefly after a subprocess exits.
  await Promise.all(roots.splice(0).map(root =>
    rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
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

/** One ast-grep `--json=stream` record carrying a rewrite, matching the CLI's emitted field set. */
function rewriteRecord(
  file: string,
  line: number,
  column: number,
  text: string,
  replacement: string,
  startByte: number,
  endByte: number,
): string {
  return JSON.stringify({
    text,
    range: {
      byteOffset: { start: startByte, end: endByte },
      start: { line, column },
      end: { line, column: column + text.length },
    },
    file,
    lines: text,
    charCount: { leading: column, trailing: 0 },
    replacement,
    replacementOffsets: { start: startByte, end: endByte },
    language: 'TypeScript',
    metaVariables: { single: {}, multi: {}, transformed: {} },
  })
}

/** Build one rewrite for the pure applier tests. */
function rewrite(startByte: number, endByte: number, replacement: string, path = 'a.ts'): AstGrep.AstRewrite {
  return { path, file: `/ws/${path}`, startByte, endByte, replacement, text: 'old', line: 1, column: 1 }
}

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

describe('ast_replace stream parsing', () => {
  it('reads byte offsets, relativizes the path, and converts positions to one-based', () => {
    const rewrites = AstGrep.parseAstRewriteStream(
      rewriteRecord('/ws/src/a.ts', 0, 10, 'fetch(one)', 'request(one)', 10, 20),
      '/ws',
    )
    expect(rewrites).toEqual([{
      path: 'src/a.ts',
      file: '/ws/src/a.ts',
      startByte: 10,
      endByte: 20,
      replacement: 'request(one)',
      text: 'fetch(one)',
      line: 1,
      column: 11,
    }])
  })

  it('sorts by path then byte offset and ignores blank lines', () => {
    const stream = [
      rewriteRecord('/ws/b.ts', 4, 0, 'b()', 'c()', 40, 43),
      '',
      rewriteRecord('/ws/a.ts', 2, 0, 'later()', 'x()', 30, 37),
      rewriteRecord('/ws/a.ts', 0, 0, 'first()', 'y()', 5, 12),
    ].join('\n')
    expect(AstGrep.parseAstRewriteStream(stream, '/ws').map(entry => `${entry.path}:${String(entry.startByte)}`))
      .toEqual(['a.ts:5', 'a.ts:30', 'b.ts:40'])
  })

  it('rejects a record with no replacement, which means the command did not request one', () => {
    expect(() => AstGrep.parseAstRewriteStream(
      JSON.stringify({ text: 'x', range: { byteOffset: { start: 0, end: 1 }, start: { line: 0, column: 0 } }, file: '/ws/a.ts' }),
      '/ws',
    )).toThrow(/without a replacement/)
  })

  it('rejects a record whose range carries no byte offsets', () => {
    expect(() => AstGrep.parseAstRewriteStream(
      JSON.stringify({ text: 'x', replacement: 'y', range: { start: { line: 0, column: 0 } }, file: '/ws/a.ts' }),
      '/ws',
    )).toThrow(/without a byteOffset/)
  })

  it('accepts an empty replacement, which deletes the matched node', () => {
    const rewrites = AstGrep.parseAstRewriteStream(
      rewriteRecord('/ws/a.ts', 0, 0, 'debugger;', '', 0, 9),
      '/ws',
    )
    expect(rewrites[0]?.replacement).toBe('')
  })
})

describe('ast_replace planning', () => {
  it('groups rewrites by their execution-world file, preserving first-seen order', () => {
    const grouped = AstGrep.groupRewritesByFile([
      rewrite(0, 5, 'a()', 'a.ts'),
      rewrite(0, 5, 'b()', 'b.ts'),
      rewrite(9, 14, 'c()', 'a.ts'),
    ])
    expect([...grouped.keys()]).toEqual(['/ws/a.ts', '/ws/b.ts'])
    expect(grouped.get('/ws/a.ts')).toHaveLength(2)
  })

  it('applies rewrites from the highest byte offset down so every offset stays valid', () => {
    const before = bytesOf('const a = fetch(one)\nconst b = fetch(two)\n')
    const after = AstGrep.applyRewrites(before, [
      rewrite(10, 20, 'request(one)'),
      rewrite(31, 41, 'request(two)'),
    ])
    expect(textOf(after)).toBe('const a = request(one)\nconst b = request(two)\n')
  })

  it('applies a replacement that grows and one that shrinks the file', () => {
    const before = bytesOf('a\nb\n')
    expect(textOf(AstGrep.applyRewrites(before, [rewrite(0, 1, 'longer')]))).toBe('longer\nb\n')
    expect(textOf(AstGrep.applyRewrites(before, [rewrite(0, 1, '')]))).toBe('\nb\n')
  })

  it('returns the input unchanged when there is nothing to apply', () => {
    const before = bytesOf('a\n')
    expect(textOf(AstGrep.applyRewrites(before, []))).toBe('a\n')
  })

  it('rejects overlapping matches instead of picking a winner', () => {
    expect(() => AstGrep.applyRewrites(bytesOf('abcdefghij'), [
      rewrite(0, 6, 'X'),
      rewrite(4, 9, 'Y'),
    ])).toThrow(/overlapping matches/)
  })

  it('rejects an empty or out-of-range byte range', () => {
    expect(() => AstGrep.applyRewrites(bytesOf('abc'), [rewrite(2, 2, 'X')]))
      .toThrow(/invalid byte range 2-2/)
    expect(() => AstGrep.applyRewrites(bytesOf('abc'), [rewrite(0, 9, 'X')]))
      .toThrow(/invalid byte range 0-9/)
  })

  it('compares byte spans and measures the line delta', () => {
    expect(AstGrep.equalBytes(bytesOf('a'), bytesOf('a'))).toBe(true)
    expect(AstGrep.equalBytes(bytesOf('a'), bytesOf('b'))).toBe(false)
    expect(AstGrep.equalBytes(bytesOf('a'), bytesOf('ab'))).toBe(false)
    expect(AstGrep.lineDelta(bytesOf('a\nb\n'), bytesOf('a\n'))).toBe(-1)
    expect(AstGrep.lineDelta(bytesOf('a\n'), bytesOf('a\nb\nc\n'))).toBe(2)
  })

  it('counts files and rewrites into the result value', () => {
    const value = AstGrep.buildReplaceValue([{ path: 'a.ts', rewrites: 2, lineDelta: 0 }], 'apply')
    expect(value).toEqual({
      mode: 'apply',
      changedFiles: 1,
      totalRewrites: 2,
      files: [{ path: 'a.ts', rewrites: 2, lineDelta: 0 }],
    })
  })

  it('renders an applied run, a preview, and a no-op distinctly', () => {
    const files = [{ path: 'a.ts', rewrites: 3, lineDelta: -2 }]
    expect(AstGrep.formatReplace(AstGrep.buildReplaceValue(files, 'apply'), 'fetch($U)', 'request($U)'))
      .toBe('rewrote 3 matches in 1 file: fetch($U) → request($U)\na.ts: 3 rewrites (-2 lines)')
    expect(AstGrep.formatReplace(AstGrep.buildReplaceValue(files, 'preview'), 'fetch($U)', 'request($U)'))
      .toBe('would rewrite 3 matches in 1 file: fetch($U) → request($U)\na.ts: 3 rewrites (-2 lines)\nPreview only: no file was changed.')
    expect(AstGrep.formatReplace(AstGrep.buildReplaceValue(files, 'preview', '@@ -1,1 +1,1 @@\n-a\n+b'), 'fetch($U)', 'request($U)'))
      .toBe('would rewrite 3 matches in 1 file: fetch($U) → request($U)\na.ts: 3 rewrites (-2 lines)\nPreview only: no file was changed.\n\n@@ -1,1 +1,1 @@\n-a\n+b')
    expect(AstGrep.formatReplace(AstGrep.buildReplaceValue(files, 'preview', ''), 'fetch($U)', 'request($U)'))
      .not.toContain('\n\n')
    expect(AstGrep.formatReplace(AstGrep.buildReplaceValue([], 'apply'), 'nope()', 'x()'))
      .toBe('No structural matches for nope(); nothing to rewrite.')
  })
})

/** Run one `ast_replace` call over `sample.ts`. */
async function replace(
  ctx: Context,
  args: Record<string, unknown>,
): Promise<Awaited<ReturnType<Context['tools']['execute']>>> {
  return ctx.tools.execute({
    callId: ToolCallId('ast-replace'),
    name: 'ast_replace',
    arguments: { pattern: 'fetch($URL)', rewrite: 'request($URL)', lang: 'typescript', paths: ['sample.ts'], ...args },
    signal: new AbortController().signal,
  })
}

describe('ast_replace tool', { timeout: 30_000 }, () => {
  it('rewrites matched nodes and leaves the same text inside a comment alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), '// fetch(url)\nconst result = fetch(url)\n')
    const ctx = await setup(root)

    const result = await replace(ctx, {})

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'apply', changedFiles: 1, totalRewrites: 1 })
    // The comment keeps its text: matching is structural, so applying is too.
    await expect(readFile(join(root, 'sample.ts'), 'utf8'))
      .resolves.toBe('// fetch(url)\nconst result = request(url)\n')
  })

  it('plans and validates a preview without changing a file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const result = fetch(url)\n')
    const ctx = await setup(root)

    const result = await replace(ctx, { preview: true })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'preview', changedFiles: 1, totalRewrites: 1 })
    const diff = (result.value as { diff?: string }).diff ?? ''
    expect(diff).toMatch(/^diff --git a\/sample\.ts b\/sample\.ts\n--- a\/sample\.ts\n\+\+\+ b\/sample\.ts\n@@ /)
    expect(diff).toMatch(/^-.*fetch\(/m)
    expect(diff).toMatch(/^\+.*request\(/m)
    await expect(readFile(join(root, 'sample.ts'), 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })

  it('reports nothing changed when the rewrite reproduces the matched text', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const result = fetch(url)\n')
    const ctx = await setup(root)

    const result = await replace(ctx, { rewrite: 'fetch($URL)' })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'apply', changedFiles: 0, totalRewrites: 0 })
    await expect(readFile(join(root, 'sample.ts'), 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })

  it('fails the whole call when the plan exceeds the rewrite limit, leaving every file untouched', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'fetch(one)\nfetch(two)\n')
    const ctx = await setup(root, { maxRewrites: 1 })

    const result = await replace(ctx, {})

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/over the 1-rewrite limit/)
    await expect(readFile(join(root, 'sample.ts'), 'utf8')).resolves.toBe('fetch(one)\nfetch(two)\n')
  })

  it('rejects an empty rewrite so an unset argument cannot delete code', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'fetch(url)\n')
    const ctx = await setup(root)

    const result = await replace(ctx, { rewrite: '' })

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/rewrite must be a non-empty string/)
  })

  it('rejects a path outside the workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    const outside = await mkdtemp(join(tmpdir(), 'ta-ast-replace-outside-'))
    roots.push(root, outside)
    await writeFile(join(outside, 'other.ts'), 'fetch(url)\n')
    const ctx = await setup(root)

    const result = await replace(ctx, { paths: [join(outside, 'other.ts')] })

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/outside the workspace/)
  })

  it('returns an empty success result when the pattern matches nothing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const value = 1\n')
    const ctx = await setup(root)

    const result = await replace(ctx, {})

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'apply', changedFiles: 0, totalRewrites: 0, files: [] })
  })

  it('restores the rewrite when a configured check fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const result = fetch(url)\n')
    const ctx = await setup(root, undefined, {
      commands: [{ name: 'reject', argv: [process.execPath, '-e', 'console.error("bad code"); process.exit(1)'] }],
    })

    const result = await replace(ctx, {})

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/validation failed: reject exited with exit code 1/)
    // The transaction restored the file instead of publishing a broken rewrite.
    await expect(readFile(join(root, 'sample.ts'), 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })

  it('runs the same validation for a preview and still leaves the file untouched', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-replace-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), 'const result = fetch(url)\n')
    const ctx = await setup(root, undefined, {
      commands: [{ name: 'accept', argv: [process.execPath, '-e', 'process.exit(0)'] }],
    })

    const result = await replace(ctx, { preview: true })

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ mode: 'preview', changedFiles: 1, totalRewrites: 1 })
    await expect(readFile(join(root, 'sample.ts'), 'utf8')).resolves.toBe('const result = fetch(url)\n')
  })
})

describe('ast_replace publication', { timeout: 30_000 }, () => {
  /** Two files and their planned rewrites, read through the mounted provider. */
  async function plan(ctx: Context, root: string): Promise<AstGrep.PlannedRewrite[]> {
    const entries: AstGrep.PlannedRewrite[] = []
    for (const name of ['a.ts', 'b.ts']) {
      const target = await ctx.fs.resolve(name, { cwd: root })
      const info = (await ctx.fs.stat(target))!
      const before = bytesOf(`const x = ${name}\n`)
      entries.push({
        target,
        path: name,
        version: info.version,
        before,
        after: bytesOf(`const y = ${name}\n`),
        rewrites: 1,
      })
    }
    return entries
  }

  it('restores every file already written when a later write fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-publish-'))
    roots.push(root)
    await writeFile(join(root, 'a.ts'), 'const x = a.ts\n')
    await writeFile(join(root, 'b.ts'), 'const x = b.ts\n')
    const ctx = await setup(root)
    const planned = await plan(ctx, root)

    let calls = 0
    const sink: AstGrep.RewriteSink = {
      writeBytes: async (target, content, expected, signal) => {
        calls += 1
        if (calls === 2) throw new Error('injected write failure')
        return await ctx.fs.writeBytes(target, content, expected, signal)
      },
    }

    await expect(AstGrep.publishRewrites(sink, ctx.executionSafety, planned, false, new AbortController().signal))
      .rejects.toThrow(/injected write failure/)

    // The first file was written, so only the rollback can explain its old content.
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const x = a.ts\n')
    await expect(readFile(join(root, 'b.ts'), 'utf8')).resolves.toBe('const x = b.ts\n')
  })

  it('names the files a failing rollback could not restore', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-publish-'))
    roots.push(root)
    await writeFile(join(root, 'a.ts'), 'const x = a.ts\n')
    await writeFile(join(root, 'b.ts'), 'const x = b.ts\n')
    const ctx = await setup(root)
    const planned = await plan(ctx, root)

    let calls = 0
    const sink: AstGrep.RewriteSink = {
      writeBytes: async (target, content, expected, signal) => {
        calls += 1
        if (calls === 2) {
          // Replace the already-written file with a directory of the same name, so
          // the rollback has nowhere to put the captured bytes back.
          await rm(join(root, 'a.ts'), { force: true })
          await mkdir(join(root, 'a.ts'))
          throw new Error('injected write failure')
        }
        return await ctx.fs.writeBytes(target, content, expected, signal)
      },
    }

    await expect(AstGrep.publishRewrites(sink, ctx.executionSafety, planned, false, new AbortController().signal))
      .rejects.toThrow(/injected write failure — and the rollback could not restore 1 file\(s\)/)
  })

  it('renders no file results and no observations for an empty plan', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-publish-'))
    roots.push(root)
    const ctx = await setup(root)

    const outcome = await AstGrep.publishRewrites(ctx.fs, ctx.executionSafety, [], false, new AbortController().signal)

    expect(outcome.files).toEqual([])
    expect(outcome.observed.size).toBe(0)
  })
})

/** Mount the real filesystem, subprocess, safety, and prompt stack around the AST tools. */
async function setup(
  root: string,
  config?: Record<string, unknown>,
  validation?: Record<string, unknown>,
): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety, { root })
  await ctx.plugin(EditValidation, validation)
  await ctx.plugin(AstGrep, config)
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

// The tool describes spawn the packaged ast-grep binary (and, for the
// validation cases, a second short-lived process). Vitest's 5s default is a
// budget for in-process work, so it flakes here when the suite runs beside the
// rest of the repository; these are wall-clock waits for real processes.
describe('ast_search tool', { timeout: 30_000 }, () => {
  it('returns structured matches and ignores the same text inside a comment', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-grep-'))
    roots.push(root)
    await writeFile(join(root, 'sample.ts'), '// fetch(url)\nconst result = fetch(url)\n')
    const ctx = await setup(root)

    const result = await search(ctx, ['sample.ts'])

    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ fileCount: 1, omitted: 0 })
    type MatchList = { matches: { path: string; line: number; column: number; text: string; metaVariables: string }[] }
    const matches = (result.value as MatchList).matches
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
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-grep-'))
    const outside = await mkdtemp(join(tmpdir(), 'ta-ast-outside-'))
    roots.push(root, outside)
    await writeFile(join(outside, 'other.ts'), 'fetch(url)\n')
    const ctx = await setup(root)

    const result = await search(ctx, [join(outside, 'other.ts')])

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/outside the workspace/)
  })

  it('rejects an absent path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-grep-'))
    roots.push(root)
    const ctx = await setup(root)

    const result = await search(ctx, ['missing.ts'])

    expect(result.isError).toBe(true)
    expect(result.error?.message).toMatch(/does not exist/)
  })

  it('returns an empty success result when the pattern matches nothing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-ast-grep-'))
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

