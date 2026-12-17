import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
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
import Lsp, { LspProviderId } from '@eddym06/traceagent-lsp'
import type { LspDocumentSymbol } from '@eddym06/traceagent-lsp'
import { FsVersion } from '@eddym06/traceagent-fs'
import type { FsWriteIntent } from '@eddym06/traceagent-fs'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as MultiFileEdit from '../src/index.ts'
import { attachedStart, formatPatchResult, messageOf, renderDiff, validatePatchArgs } from '../src/patch.ts'
import { editedPaths } from '../src/checkpoint.ts'
import type { PatchArgs, PatchOperation } from '../src/patch.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-patch-')))
  roots.push(root)
  return root
}

type Outline = readonly LspDocumentSymbol[] | Error | 'odd'

interface SetupOptions { outline?: Outline; validation?: Record<string, unknown>; config?: MultiFileEdit.Config }

async function setup(root: string, options: SetupOptions = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation, options.validation)
  if (options.outline !== undefined) {
    const outline = options.outline
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('fake'),
      extensionToLanguage: { '.ts': 'typescript', '.py': 'python' },
      query: async (request) => {
        if (request.filePath.endsWith('.py')) throw 'plain failure' as unknown as Error
        if (outline instanceof Error) throw outline
        if (outline === 'odd') return { kind: 'hover', hover: undefined } as never
        return { kind: 'symbols', symbols: outline }
      },
    })
  }
  await ctx.plugin(MultiFileEdit, options.config ?? {})
  return ctx
}

async function run(ctx: Context, args: unknown): Promise<{ isError: boolean; text: string; value: unknown }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId('patch-call'),
    name: 'patch',
    arguments: args,
    signal: new AbortController().signal,
  })
  const text = result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
  return { isError: result.isError, text, value: result.value }
}

const range = (from: number, to: number, endCharacter = 1) => ({
  start: { line: from, character: 0 },
  end: { line: to, character: endCharacter },
})
const symbol = (name: string, from: number, to: number, children: LspDocumentSymbol[] = []): LspDocumentSymbol => ({
  name, kind: 'function', range: range(from, to), selectionRange: range(from, from), children,
})

const SOURCE = [
  'export class Parser {',
  '  /** Parse it. */',
  '  parse(): number {',
  '    return 1',
  '  }',
  '}',
  '',
  'export function parse(): number {',
  '  return 2',
  '}',
  '',
].join('\n')
const OUTLINE = [symbol('Parser', 0, 5, [symbol('parse', 2, 4)]), symbol('parse', 7, 9)]

describe('patch tool', () => {
  it('applies replace, create, delete, and diff operations atomically, with a diff in the result', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const a = 1\nconst b = 2\n')
    await writeFile(join(root, 'gone.ts'), 'bye\n')
    await writeFile(join(root, 'c.ts'), 'one\ntwo\n')
    const ctx = await setup(root)
    const result = await run(ctx, {
      operations: [
        { op: 'replace', file_path: 'a.ts', old_string: 'const a = 1', new_string: 'const a = 10' },
        { op: 'create', file_path: 'nested/new.ts', content: 'export const n = 1\n' },
        { op: 'delete', file_path: 'gone.ts' },
        { op: 'diff', patch: '*** Begin Patch\n*** Update File: c.ts\n one\n-two\n+three\n*** End Patch' },
      ],
    })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({
      mode: 'apply',
      files: [
        { path: join(root, 'a.ts'), operation: 'update', linesAdded: 1, linesRemoved: 1 },
        { path: join(root, 'nested/new.ts'), operation: 'create', linesAdded: 1, linesRemoved: 0 },
        { path: join(root, 'gone.ts'), operation: 'delete', linesAdded: 0, linesRemoved: 1 },
        { path: join(root, 'c.ts'), operation: 'update' },
      ],
      warnings: [],
    })
    expect(result.text).toContain('Applied: ')
    expect(result.text).toContain('-const a = 1\n+const a = 10')
    expect(result.text).toContain('(create)')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const a = 10\nconst b = 2\n')
    await expect(readFile(join(root, 'nested/new.ts'), 'utf8')).resolves.toBe('export const n = 1\n')
    await expect(stat(join(root, 'gone.ts'))).rejects.toThrow()
    await expect(readFile(join(root, 'c.ts'), 'utf8')).resolves.toBe('one\nthree\n')
  })

  it('writes nothing when a later operation fails, and names it', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const a = 1\n')
    const ctx = await setup(root)
    const result = await run(ctx, {
      operations: [
        { op: 'replace', file_path: 'a.ts', old_string: 'const a = 1', new_string: 'const a = 2' },
        { op: 'replace', file_path: 'a.ts', old_string: 'missing', new_string: 'x' },
      ],
    })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('operation 2 of 2 (a.ts) failed, so nothing was written: old_string was not found')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const a = 1\n')
  })

  it('previews without writing, and notes a loose match', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'if (x) {\n        go()\n}\n')
    const ctx = await setup(root, { config: { patchDiffLines: 3 } })
    const result = await run(ctx, {
      preview: true,
      operations: [
        { op: 'replace', file_path: 'a.ts', old_string: 'go()', new_string: 'stop()' },
        { op: 'replace', file_path: 'a.ts', old_string: 'if (x) {\n  stop()\n}', new_string: 'if (y) {\n  stop()\n}' },
        { op: 'create', file_path: 'b.ts', content: 'x\n' },
      ],
    })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('Previewed (nothing written)')
    expect(result.text).toContain('more diff lines not shown')
    expect(result.text).toContain('Warning: ')
    expect(result.text).toContain('matched ignoring indentation')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('if (x) {\n        go()\n}\n')
    await expect(stat(join(root, 'b.ts'))).rejects.toThrow()
  })

  it('refuses a change that adds syntax errors unless allowed', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const a = 1\n')
    await writeFile(join(root, 'broken.json'), '{"a": }\n')
    const ctx = await setup(root)
    const refused = await run(ctx, { operations: [{ op: 'replace', file_path: 'a.ts', old_string: 'const a = 1', new_string: 'const a = (' }] })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('would leave')
    expect(refused.text).toContain('syntax errors (line 1:')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const a = 1\n')
    // A file that was already broken may stay as broken.
    const already = await run(ctx, { operations: [{ op: 'replace', file_path: 'broken.json', old_string: '"a"', new_string: '"b"' }] })
    expect(already.isError).toBe(false)
    const allowed = await run(ctx, { allow_syntax_errors: true, operations: [{ op: 'replace', file_path: 'a.ts', old_string: 'const a = 1', new_string: 'const a = (' }] })
    expect(allowed.isError).toBe(false)
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const a = (\n')
    const created = await run(ctx, { operations: [{ op: 'create', file_path: 'c.json', content: '{' }] })
    expect(created.text).toContain('c.json with syntax errors')
  })

  it('warns when a file was not read or changed since it was read', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'a\n')
    await writeFile(join(root, 'b.ts'), 'b\n')
    await writeFile(join(root, 'c.ts'), 'c\n')
    const ctx = await setup(root)
    ctx.on('fs/write-intent', async (target, _actor, next): Promise<FsWriteIntent | undefined> => {
      if (target.displayPath.endsWith('a.ts')) return { kind: 'createIfAbsent' }
      if (target.displayPath.endsWith('b.ts')) return { kind: 'replaceIfVersion', version: FsVersion('old') }
      return await next()
    })
    const result = await run(ctx, {
      operations: ['a', 'b', 'c'].map(name => ({ op: 'replace', file_path: `${name}.ts`, old_string: name, new_string: `${name}2` })),
    })
    expect(result.isError).toBe(false)
    expect((result.value as { warnings: string[] }).warnings).toEqual([
      `${join(root, 'a.ts')} was not read in this conversation; check the diff above.`,
      `${join(root, 'b.ts')} changed since you last read it; the change was applied to its current text.`,
    ])
  })

  it('rolls back when edit validation fails', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const a = 1\n')
    const ctx = await setup(root, { validation: { commands: [{ name: 'reject', argv: [process.execPath, '-e', 'process.exit(1)'] }] } })
    const result = await run(ctx, { operations: [{ op: 'replace', file_path: 'a.ts', old_string: '1', new_string: '2' }] })
    expect(result.isError).toBe(true)
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('const a = 1\n')
  })

  it('reports missing files, existing files, directories, outside paths, and no-op calls', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'a\n')
    await mkdir(join(root, 'dir'))
    const ctx = await setup(root)
    const cases: Array<[unknown, string]> = [
      [{ op: 'replace', file_path: 'missing.ts', old_string: 'a', new_string: 'b' }, 'missing.ts does not exist'],
      [{ op: 'create', file_path: 'a.ts', content: 'x' }, 'already exists; edit it instead'],
      [{ op: 'delete', file_path: 'dir' }, 'not a regular file'],
      [{ op: 'delete', file_path: join(tmpdir(), 'elsewhere.ts') }, 'outside the workspace'],
      [{ op: 'diff', patch: '*** Add File: a.ts\n+x\n' }, 'already exists, so it cannot be added'],
      [{ op: 'diff', patch: '*** Delete File: none.ts\n' }, 'none.ts does not exist'],
      [{ op: 'diff', patch: '*** Update File: a.ts\n-zzz\n+y\n' }, 'hunk 1 of 1 did not apply'],
    ]
    for (const [operation, message] of cases) {
      const result = await run(ctx, { operations: [operation] })
      expect(result.isError, message).toBe(true)
      expect(result.text).toContain(message)
    }
    const noop = await run(ctx, { operations: [{ op: 'create', file_path: 'n.ts', content: 'x' }, { op: 'delete', file_path: 'n.ts' }] })
    expect(noop.text).toContain('nothing to write')
    const both = await run(ctx, { operations: [{ op: 'diff', patch: '*** Add File: z.ts\n+1\n*** Delete File: a.ts\n' }] })
    expect(both.isError).toBe(false)
    await expect(readFile(join(root, 'z.ts'), 'utf8')).resolves.toBe('1\n')
  })

  it('inserts at the start or end of a file', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'middle\n')
    await writeFile(join(root, 'empty.ts'), '')
    const ctx = await setup(root)
    const result = await run(ctx, {
      operations: [
        { op: 'insert', file_path: 'a.ts', position: 'before', new_string: 'first' },
        { op: 'insert', file_path: 'a.ts', position: 'after', new_string: 'last', symbol: '' },
        { op: 'insert', file_path: 'empty.ts', position: 'after', new_string: 'only' },
      ],
    })
    expect(result.isError).toBe(false)
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('first\nmiddle\nlast\n')
    await expect(readFile(join(root, 'empty.ts'), 'utf8')).resolves.toBe('only\n')
  })
})

describe('patch by declaration', () => {
  it('replaces a declaration and inserts around one, re-indented', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), SOURCE)
    const ctx = await setup(root, { outline: OUTLINE })
    const result = await run(ctx, {
      operations: [
        { op: 'insert', file_path: 'a.ts', symbol: 'Parser', position: 'after', new_string: '\nconst after = 1' },
        { op: 'insert', file_path: 'a.ts', symbol: 'Parser.parse', position: 'before', new_string: 'reset(): void {}' },
        { op: 'insert', file_path: 'a.ts', symbol: 'Parser.parse', position: 'after', new_string: '    done(): void {}' },
        { op: 'replace_symbol', file_path: 'a.ts', symbol: 'Parser.parse', new_string: 'parse(): number {\n  return 3\n}' },
      ],
    })
    expect(result.text).not.toContain('failed')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe([
      'export class Parser {',
      '  reset(): void {}',
      '  /** Parse it. */',
      '  parse(): number {',
      '    return 3',
      '  }',
      '    done(): void {}',
      '}',
      '',
      'const after = 1',
      '',
      'export function parse(): number {',
      '  return 2',
      '}',
      '',
    ].join('\n'))
  })

  it('explains ambiguous, missing, and moved declarations', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), SOURCE)
    const ctx = await setup(root, { outline: OUTLINE })
    const ambiguous = await run(ctx, { operations: [{ op: 'replace_symbol', file_path: 'a.ts', symbol: 'parse', new_string: 'x' }] })
    expect(ambiguous.text).toContain('"parse" names 2 declarations in')
    expect(ambiguous.text).toContain('(lines 3, 8); name its parent, such as Parent.parse')
    const missing = await run(ctx, { operations: [{ op: 'replace_symbol', file_path: 'a.ts', symbol: 'nope', new_string: 'x' }] })
    expect(missing.text).toContain('its top-level symbols are Parser, parse')
    const moved = await run(ctx, {
      operations: [
        { op: 'replace', file_path: 'a.ts', old_string: 'return 1', new_string: 'return 5' },
        { op: 'replace_symbol', file_path: 'a.ts', symbol: 'Parser.parse', new_string: 'x' },
      ],
    })
    expect(moved.text).toContain('an earlier operation in this call changed "Parser.parse"')
    const shifted = await run(ctx, {
      operations: [
        { op: 'insert', file_path: 'a.ts', position: 'before', new_string: '// header' },
        { op: 'replace_symbol', file_path: 'a.ts', symbol: 'Parser.parse', new_string: 'parse(): number {\n  return 7\n}' },
      ],
    })
    expect(shifted.isError).toBe(false)
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toContain('// header\nexport class Parser {\n  /** Parse it. */\n  parse(): number {\n    return 7\n  }')
    const fresh = await run(ctx, {
      operations: [
        { op: 'create', file_path: 'new.ts', content: 'x\n' },
        { op: 'replace_symbol', file_path: 'new.ts', symbol: 'x', new_string: 'y' },
      ],
    })
    expect(fresh.text).toContain('is new in this call')
    await writeFile(join(root, 'a.ts'), SOURCE)
    const removed = await run(ctx, { operations: [{ op: 'replace_symbol', file_path: 'a.ts', symbol: 'Parser.parse', new_string: '' }] })
    expect(removed.isError).toBe(false)
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toContain('  /** Parse it. */\n}')
  })

  it('reports an outline failure, an empty outline, and no language server', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), SOURCE)
    await writeFile(join(root, 'a.md'), SOURCE)
    const failing = await setup(root, { outline: new Error('server crashed') })
    expect((await run(failing, { operations: [{ op: 'replace_symbol', file_path: 'a.ts', symbol: 'x', new_string: 'y' }] })).text)
      .toContain('could not outline')
    expect((await run(failing, { operations: [{ op: 'replace_symbol', file_path: 'a.md', symbol: 'x', new_string: 'y' }] })).text)
      .toContain('no LSP provider handles')
    await writeFile(join(root, 'a.py'), 'def f():\n    pass\n')
    expect((await run(failing, { operations: [{ op: 'replace_symbol', file_path: 'a.py', symbol: 'x', new_string: 'y' }] })).text)
      .toContain('(plain failure)')
    const odd = await setup(root, { outline: 'odd' })
    expect((await run(odd, { operations: [{ op: 'replace_symbol', file_path: 'a.ts', symbol: 'x', new_string: 'y' }] })).text)
      .toMatch(/"x" was not found in .*a\.ts$/u)
    const none = await setup(root)
    expect((await run(none, { operations: [{ op: 'insert', file_path: 'a.ts', symbol: 'x', position: 'after', new_string: 'y' }] })).text)
      .toContain('needs a language server')
  })
})

describe('patch helpers', () => {
  it('validates operations before touching files', () => {
    const bad: Array<[PatchArgs, string]> = [
      [{ operations: [] }, 'at least one operation'],
      [{ operations: Array.from({ length: 101 }, (): PatchOperation => ({ op: 'delete', file_path: 'a' })) }, 'more than 100'],
      [{ operations: [{ op: 'diff' }] }, 'operation 1 (diff) needs patch'],
      [{ operations: [{ op: 'delete' }] }, 'needs file_path'],
      [{ operations: [{ op: 'replace', file_path: 'a', old_string: 'x' }] }, 'needs new_string'],
      [{ operations: [{ op: 'replace', file_path: 'a', old_string: '', new_string: 'x' }] }, 'needs old_string'],
      [{ operations: [{ op: 'replace', file_path: 'a', old_string: 'x', new_string: 'x' }] }, 'must differ'],
      [{ operations: [{ op: 'replace_symbol', file_path: 'a', new_string: 'x' }] }, 'needs symbol'],
      [{ operations: [{ op: 'insert', file_path: 'a', new_string: 'x' }] }, 'needs position'],
      [{ operations: [{ op: 'create', file_path: 'a' }] }, 'needs content'],
    ]
    for (const [args, message] of bad) expect(() => { validatePatchArgs(args) }).toThrow(message)
    const fine: PatchArgs = { operations: [{ op: 'create', file_path: 'a', content: '' }, { op: 'replace_symbol', file_path: 'a', symbol: 's', new_string: '' }] }
    expect(() => { validatePatchArgs(fine) }).not.toThrow()
    expect(() => { validatePatchArgs({ operations: 'x' } as unknown as PatchArgs) }).toThrow('at least one operation')
  })

  it('finds where an insertion before a declaration belongs', () => {
    expect(attachedStart(['x', '', '// a', '/** b */', '@dec', 'fn'], 5)).toBe(2)
    expect(attachedStart(['# c', 'def f'], 1)).toBe(0)
    expect(attachedStart(['fn'], 0)).toBe(0)
  })

  it('names a thrown value and the files a patch call changes', () => {
    expect(messageOf(new Error('boom'))).toBe('boom')
    expect(messageOf('plain')).toBe('plain')
    expect(editedPaths('patch', { operations: [{ op: 'delete', file_path: 'a.ts' }] })).toEqual(['a.ts'])
  })

  it('renders the diff and the summary', () => {
    expect(renderDiff([{ path: 'a', before: 'x', after: 'y' }], 100)).toBe('--- a\n+++ a\n@@ -1,1 +1,1 @@\n-x\n+y')
    expect(formatPatchResult({ mode: 'apply', files: [{ path: 'a', operation: 'delete', linesAdded: 0, linesRemoved: 1 }], diff: 'd', warnings: [] }))
      .toBe('Applied: a (delete) +0 -1\n\nd')
  })
})
