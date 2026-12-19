import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import EditValidation from '@eddym06/traceagent-edit-validation'
import Lsp, { LspProviderId, type LspFileEdit, type LspProvider, type LspProviderQuery, type LspQueryResult } from '@eddym06/traceagent-lsp'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as ToolLsp from '@eddym06/traceagent-tool-lsp'
import {
  applyTextEdits,
  decodeSource,
  formatRename,
  lineStarts,
  offsetAt,
  parseRenameArgs,
} from '@eddym06/traceagent-tool-lsp'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(): Promise<string> {
  // Windows may report the temp dir by its 8.3 short name; the tool reports canonical paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-lsp-rename-')))
  roots.push(root)
  return root
}

const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } })

/** A provider answering every query with the given result, recording what it was asked. */
function provider(answer: (request: LspProviderQuery) => LspQueryResult): LspProvider & { seen: LspProviderQuery[] } {
  const seen: LspProviderQuery[] = []
  return {
    id: LspProviderId('rename-stub'),
    extensionToLanguage: { '.ts': 'typescript' },
    seen,
    query(request) {
      seen.push(request)
      return Promise.resolve(answer(request))
    },
  }
}

/** A rename answer over workspace-relative file names. */
function edit(root: string, changes: Record<string, LspFileEdit['edits']>): LspQueryResult {
  return {
    kind: 'workspaceEdit',
    changes: Object.entries(changes).map(([file, edits]) => ({ uri: pathToFileURL(join(root, file)).href, edits })),
    resolvedWorkspaceUri: pathToFileURL(root).href,
  }
}

/** Mount the real filesystem, transaction, and validation stack with one stub language server. */
async function setup(
  root: string,
  answer: (request: LspProviderQuery) => LspQueryResult,
  options: { validation?: Record<string, unknown>; config?: ToolLsp.Config } = {},
): Promise<{ ctx: Context; seen: LspProviderQuery[]; observed: string[] }> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation, options.validation)
  await ctx.plugin(Lsp)
  const stub = provider(answer)
  ;(ctx.lsp as Lsp).registerProvider(stub)
  await ctx.plugin(ToolLsp, options.config ?? {})
  const observed: string[] = []
  ctx.on('fs/observed', (target) => { observed.push(target.displayPath) })
  return { ctx, seen: stub.seen, observed }
}

function rename(ctx: Context, root: string | null, args: unknown) {
  return ctx.tools.execute({
    callId: ToolCallId('lsp-rename'),
    name: 'lsp_rename',
    arguments: args,
    signal: new AbortController().signal,
    ...root === null ? {} : { agent: { session: { header: { cwd: root } } } as never },
  })
}

function errorText(result: { content: readonly unknown[] }): string {
  return JSON.stringify(result.content)
}

describe('lsp_rename', () => {
  it('renames across files atomically and records each new version', async () => {
    const root = await tempRoot()
    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'src', 'a.ts'), 'export const oldName = 1\n')
    await writeFile(join(root, 'b.ts'), 'import { oldName } from "./src/a"\nconsole.log(oldName)\n')
    const { ctx, seen, observed } = await setup(root, () => edit(root, {
      'src/a.ts': [{ range: range(0, 13, 20), newText: 'newName' }],
      'b.ts': [{ range: range(0, 9, 16), newText: 'newName' }, { range: range(1, 12, 19), newText: 'newName' }],
    }))

    const result = await rename(ctx, root, { file_path: 'src/a.ts', line: 1, character: 14, new_name: 'newName' })

    expect(result.isError).toBe(false)
    expect(seen[0]).toMatchObject({ operation: 'rename', filePath: 'src/a.ts', position: { line: 0, character: 13 }, newName: 'newName', workspaceRoot: root })
    expect(result.value).toEqual({
      mode: 'apply',
      oldName: 'oldName',
      newName: 'newName',
      files: [{ path: 'src/a.ts', edits: 1 }, { path: 'b.ts', edits: 2 }],
    })
    expect(result.content).toEqual([{ type: 'text', text: 'Renamed oldName to newName: 3 edits in 2 files.\nsrc/a.ts  (1)\nb.ts  (2)' }])
    await expect(readFile(join(root, 'src', 'a.ts'), 'utf8')).resolves.toBe('export const newName = 1\n')
    await expect(readFile(join(root, 'b.ts'), 'utf8')).resolves.toBe('import { newName } from "./src/a"\nconsole.log(newName)\n')
    expect(observed).toEqual([join(root, 'src', 'a.ts'), join(root, 'b.ts')])
  })

  it('fences the transaction with the session standing sandbox policy', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    const { ctx } = await setup(root, () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }] }))
    const policy = { mode: 'workspace-write', workspaceRoot: root }
    vi.spyOn(ctx.executionSafety, 'standingPolicy').mockResolvedValue(policy as never)
    const begin = vi.spyOn(ctx.executionSafety, 'begin')

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' })

    expect(result.isError).toBe(false)
    expect(begin.mock.calls[0]?.[1]).toMatchObject({ sandboxPolicy: policy })
  })

  it('previews without writing anything', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    const { ctx, observed } = await setup(root, () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }] }))

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y', preview: true })

    expect(result.content).toEqual([{ type: 'text', text: 'Would rename x to y: 1 edit in 1 file (no files changed).\na.ts  (1)' }])
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('let x = 1\n')
    expect(observed).toEqual([])
  })

  it('names no old text when the replaced texts differ', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\nlet z = x\n')
    const { ctx } = await setup(root, () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }, { range: range(1, 4, 5), newText: 'y' }] }))

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y', preview: true })

    expect(result.value).toEqual({ mode: 'preview', newName: 'y', files: [{ path: 'a.ts', edits: 2 }] })
  })

  it('reports a rename that changes no text without writing', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    const { ctx } = await setup(root, () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'x' }] }))

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'x' })

    expect(result.value).toEqual({ mode: 'apply', oldName: 'x', newName: 'x', files: [] })
    expect(result.content).toEqual([{ type: 'text', text: 'Renaming x to x changes no text.' }])
  })

  it('keeps a byte-order mark and counts positions after it', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('let x = 1\r\nx\r\n')]))
    const { ctx } = await setup(root, () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }, { range: range(1, 0, 1), newText: 'y' }] }))

    await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' })

    const bytes = await readFile(join(root, 'a.ts'))
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(bytes.subarray(3).toString('utf8')).toBe('let y = 1\r\ny\r\n')
  })

  it('restores every file when validation rejects the result', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    await writeFile(join(root, 'b.ts'), 'x\n')
    const { ctx, observed } = await setup(
      root,
      () => edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }], 'b.ts': [{ range: range(0, 0, 1), newText: 'y' }] }),
      { validation: { commands: [{ name: 'reject', argv: [process.execPath, '-e', 'console.error("bad code"); process.exit(1)'] }] } },
    )

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' })

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('bad code')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('let x = 1\n')
    await expect(readFile(join(root, 'b.ts'), 'utf8')).resolves.toBe('x\n')
    expect(observed).toEqual([])
  })

  it('fails before writing when the server names a file outside the workspace', async () => {
    const root = await tempRoot()
    const outside = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    await writeFile(join(outside, 'lib.d.ts'), 'declare let x: number\n')
    const { ctx } = await setup(root, () => ({
      kind: 'workspaceEdit',
      changes: [
        { uri: pathToFileURL(join(root, 'a.ts')).href, edits: [{ range: range(0, 4, 5), newText: 'y' }] },
        { uri: pathToFileURL(join(outside, 'lib.d.ts')).href, edits: [{ range: range(0, 12, 13), newText: 'y' }] },
      ],
      resolvedWorkspaceUri: pathToFileURL(root).href,
    }))

    const result = await rename(ctx, root, { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' })

    expect(result.isError).toBe(true)
    expect(errorText(result)).toContain('outside the workspace')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('let x = 1\n')
  })

  it('rejects a non-file or malformed document, a missing file, and invalid UTF-8', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    await writeFile(join(root, 'bin.ts'), Buffer.from([0xff, 0xfe, 0x00]))
    const answers: LspQueryResult[] = [
      { kind: 'workspaceEdit', changes: [{ uri: 'untitled:one', edits: [{ range: range(0, 0, 1), newText: 'y' }] }], resolvedWorkspaceUri: pathToFileURL(root).href },
      { kind: 'workspaceEdit', changes: [{ uri: 'file://%zz/x.ts', edits: [{ range: range(0, 0, 1), newText: 'y' }] }], resolvedWorkspaceUri: pathToFileURL(root).href },
      edit(root, { 'gone.ts': [{ range: range(0, 0, 1), newText: 'y' }] }),
      edit(root, { 'bin.ts': [{ range: range(0, 0, 1), newText: 'y' }] }),
    ]
    let next = 0
    const { ctx } = await setup(root, () => answers[next++] as LspQueryResult)
    const args = { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' }

    expect(errorText(await rename(ctx, root, args))).toContain('not a file this tool can write')
    expect(errorText(await rename(ctx, root, args))).toContain('not a file this tool can write')
    expect(errorText(await rename(ctx, root, args))).toContain('is not an existing regular file')
    expect(errorText(await rename(ctx, root, args))).toContain('is not valid UTF-8')
  })

  it('fails when the server finds nothing, answers the wrong kind, or the rename is too large', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'let x = 1\n')
    await writeFile(join(root, 'b.ts'), 'x\n')
    const answers: LspQueryResult[] = [
      { kind: 'workspaceEdit', changes: [{ uri: pathToFileURL(join(root, 'a.ts')).href, edits: [] }], resolvedWorkspaceUri: pathToFileURL(root).href },
      { kind: 'hover', hover: null },
      edit(root, { 'a.ts': [{ range: range(0, 4, 5), newText: 'y' }], 'b.ts': [{ range: range(0, 0, 1), newText: 'y' }] }),
    ]
    let next = 0
    const { ctx } = await setup(root, () => answers[next++] as LspQueryResult, { config: { maxRenameFiles: 1 } })
    const args = { file_path: 'a.ts', line: 1, character: 5, new_name: 'y' }

    expect(errorText(await rename(ctx, root, args))).toContain('found nothing to rename')
    expect(errorText(await rename(ctx, root, args))).toContain('answered with a hover result')
    expect(errorText(await rename(ctx, root, args))).toContain('over the 1-file limit')
    await expect(readFile(join(root, 'a.ts'), 'utf8')).resolves.toBe('let x = 1\n')
  })

  it('requires a session workspace and validates its arguments', async () => {
    const root = await tempRoot()
    const { ctx } = await setup(root, () => edit(root, {}))
    expect(errorText(await rename(ctx, null, { file_path: 'a.ts', line: 1, character: 1, new_name: 'y' }))).toContain('requires a session workspace cwd')
    expect(errorText(await rename(ctx, root, { file_path: 'a.ts', line: 0, character: 1, new_name: 'y' }))).toContain('line must be a positive integer')
  })

  it('registers only while the filesystem, transactions, and validation are present', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(Lsp)
    await ctx.plugin(ToolLsp, {})
    expect(ctx.tools.get('lsp')).toBeDefined()
    expect(ctx.tools.get('lsp_rename')).toBeUndefined()
    const bare = (await ctx.systemPrompt.assemble()).sections.map(s => s.text).join('\n')
    expect(bare).not.toContain(ToolLsp.LSP_RENAME_PROMPT_TEXT)

    const root = await tempRoot()
    const { ctx: full } = await setup(root, () => edit(root, {}))
    expect(full.tools.get('lsp_rename')).toBeDefined()
    const text = (await full.systemPrompt.assemble()).sections.map(s => s.text).join('\n')
    expect(text).toContain(ToolLsp.LSP_RENAME_PROMPT_TEXT)
  })

  it('presents an edit card naming the cursor and the new name', async () => {
    const root = await tempRoot()
    const { ctx } = await setup(root, () => edit(root, {}))
    const presented = ctx.tools.get('lsp_rename')?.presentCall?.({ file_path: 'a.ts', line: 2, character: 3, new_name: 'y' })
    expect(presented).toEqual({ card: 'generic', kind: 'edit', title: 'Rename a.ts:2:3 to y', locations: [{ path: 'a.ts', line: 2 }] })
  })
})

describe('parseRenameArgs', () => {
  it('converts the cursor to zero-based and defaults preview to false', () => {
    expect(parseRenameArgs({ file_path: 'a.ts', line: 3, character: 5, new_name: 'y' }))
      .toEqual({ filePath: 'a.ts', position: { line: 2, character: 4 }, newName: 'y', preview: false })
    expect(parseRenameArgs({ file_path: 'a.ts', line: 1, character: 1, new_name: 'y', preview: true }).preview).toBe(true)
  })

  it('rejects an empty file, a blank or spaced name, and a non-positive coordinate', () => {
    expect(() => parseRenameArgs({ file_path: ' ', line: 1, character: 1, new_name: 'y' })).toThrow(/file_path/)
    expect(() => parseRenameArgs({ file_path: 'a.ts', line: 1, character: 1, new_name: ' ' })).toThrow(/new_name/)
    expect(() => parseRenameArgs({ file_path: 'a.ts', line: 1, character: 1, new_name: 'a b' })).toThrow(/new_name/)
    expect(() => parseRenameArgs({ file_path: 'a.ts', line: 1.5, character: 1, new_name: 'y' })).toThrow(/line/)
    expect(() => parseRenameArgs({ file_path: 'a.ts', line: 1, character: 0, new_name: 'y' })).toThrow(/character/)
  })
})

describe('text edits', () => {
  it('starts a line after each of the three protocol terminators', () => {
    expect(lineStarts('a\nb\r\nc\rd')).toEqual([0, 2, 5, 7])
    expect(lineStarts('')).toEqual([0])
  })

  it('clamps a character past its line end before the terminator, and rejects a missing line', () => {
    const text = 'ab\r\ncd\nef\rgh'
    const starts = lineStarts(text)
    expect(offsetAt(text, starts, { line: 0, character: 9 })).toBe(2)
    expect(offsetAt(text, starts, { line: 1, character: 9 })).toBe(6)
    expect(offsetAt(text, starts, { line: 2, character: 9 })).toBe(9)
    expect(offsetAt(text, starts, { line: 3, character: 9 })).toBe(12)
    expect(() => offsetAt(text, starts, { line: 4, character: 0 })).toThrow(/line 5/)
    expect(() => offsetAt(text, starts, { line: 0, character: -1 })).toThrow(/line 1/)
  })

  it('applies edits against the original text in any order', () => {
    const result = applyTextEdits('foo(foo)', [
      { range: range(0, 4, 7), newText: 'barbaz' },
      { range: range(0, 0, 3), newText: 'barbaz' },
    ])
    expect(result.text).toBe('barbaz(barbaz)')
    expect([...result.replaced]).toEqual(['foo'])
  })

  it('orders edits that start together by their end', () => {
    expect(applyTextEdits('ab', [{ range: range(0, 0, 2), newText: 'X' }, { range: range(0, 0, 0), newText: '>' }]).text).toBe('>X')
  })

  it('rejects an inverted or overlapping edit', () => {
    expect(() => applyTextEdits('abc', [{ range: range(0, 2, 1), newText: 'x' }])).toThrow(/end precedes its start/)
    expect(() => applyTextEdits('abcdef', [{ range: range(0, 0, 3), newText: 'x' }, { range: range(0, 2, 4), newText: 'y' }]))
      .toThrow(/overlapping/)
  })

  it('decodes with and without a byte-order mark and rejects invalid UTF-8', () => {
    expect(decodeSource(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), 'a.ts')).toEqual({ bom: new Uint8Array([0xef, 0xbb, 0xbf]), text: 'a' })
    expect(decodeSource(new Uint8Array([0x61]), 'a.ts')).toEqual({ bom: new Uint8Array(), text: 'a' })
    expect(() => decodeSource(new Uint8Array([0xc3]), 'a.ts')).toThrow(/a.ts is not valid UTF-8/)
  })
})

describe('formatRename', () => {
  it('names the new text alone when the replaced texts differ', () => {
    expect(formatRename({ mode: 'apply', newName: 'y', files: [{ path: 'a.ts', edits: 1 }] }))
      .toBe('Renamed to y: 1 edit in 1 file.\na.ts  (1)')
  })
})
