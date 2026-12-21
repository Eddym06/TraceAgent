import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import ExecutionSafety from '@eddym06/traceagent-execution-safety'
import EditValidation from '@eddym06/traceagent-edit-validation'
import Lsp, { LspProviderId, type LspCodeAction, type LspProvider, type LspProviderQuery, type LspQueryResult } from '@eddym06/traceagent-lsp'
import { ToolCallId } from '@eddym06/traceagent-llm'
import * as ToolLsp from '@eddym06/traceagent-tool-lsp'
import { blockedReason, formatCodeAction, parseCodeActionArgs } from '@eddym06/traceagent-tool-lsp'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

async function tempRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-lsp-action-')))
  roots.push(root)
  return root
}

const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } })

/** Mount the real filesystem, transaction, and validation stack with one stub language server. */
async function setup(
  root: string,
  answer: (request: LspProviderQuery) => LspQueryResult,
): Promise<{ ctx: Context; seen: LspProviderQuery[] }> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(ExecutionSafety)
  await ctx.plugin(EditValidation)
  await ctx.plugin(Lsp)
  const seen: LspProviderQuery[] = []
  const stub: LspProvider = {
    id: LspProviderId('action-stub'),
    extensionToLanguage: { '.ts': 'typescript' },
    query(request) {
      seen.push(request)
      return Promise.resolve(answer(request))
    },
  }
  ;(ctx.lsp as Lsp).registerProvider(stub)
  await ctx.plugin(ToolLsp, {})
  return { ctx, seen }
}

function actions(root: string, list: LspCodeAction[]): LspQueryResult {
  return { kind: 'codeActions', actions: list, resolvedWorkspaceUri: pathToFileURL(root).href }
}

async function call(ctx: Context, root: string | null, args: unknown): Promise<{ isError: boolean; text: string; value: unknown }> {
  const result = await ctx.tools.execute({
    callId: ToolCallId('lsp-code-action'),
    name: 'lsp_code_action',
    arguments: args,
    signal: new AbortController().signal,
    ...root === null ? {} : { agent: { session: { header: { cwd: root } } } as never },
  })
  const text = result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
  return { isError: result.isError, text, value: result.isError ? undefined : result.value }
}

describe('lsp_code_action', () => {
  it('lists the actions at the cursor without resolving any', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const x = 1\n')
    const { ctx, seen } = await setup(root, () => actions(root, [
      { title: 'Remove unused x', kind: 'quickfix', preferred: true, command: false },
      { title: 'Organize imports', kind: 'source.organizeImports', preferred: false, command: true },
      { title: 'Extract constant', preferred: false, command: false, disabled: 'Select an expression' },
    ]))
    const listed = await call(ctx, root, { file_path: 'a.ts', line: 1, character: 7 })
    expect(listed.text).toBe([
      '3 code actions:',
      '1. Remove unused x (quickfix, preferred)',
      '2. Organize imports (source.organizeImports) — cannot apply: it runs a server command, which this tool does not run',
      '3. Extract constant — cannot apply: the server disabled it: Select an expression',
      'Pass title with the exact text of one to apply it.',
    ].join('\n'))
    expect(seen[0]).toMatchObject({ operation: 'getCodeActions', position: { line: 0, character: 6 } })
    expect(seen[0]?.actionTitle).toBeUndefined()
  })

  it('applies a titled action atomically, previews without writing, and notes a skipped command', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const x = 1\nconst y = 2\n')
    const uri = pathToFileURL(join(root, 'a.ts')).href
    const { ctx, seen } = await setup(root, request => actions(root, [{
      title: request.actionTitle ?? 'none',
      preferred: false,
      command: request.actionTitle === 'Inline y',
      changes: [{ uri, edits: [{ range: range(1, 6, 7), newText: 'z' }] }, { uri: pathToFileURL(join(root, 'b.ts')).href, edits: [] }],
    }]))
    const preview = await call(ctx, root, { file_path: 'a.ts', line: 2, character: 7, title: 'Rename y', preview: true })
    expect(preview.text).toBe('Would apply "Rename y": 1 edit in 1 file (no files changed).\na.ts  (1)')
    expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('const x = 1\nconst y = 2\n')
    expect(seen[0]?.actionTitle).toBe('Rename y')

    const applied = await call(ctx, root, { file_path: 'a.ts', line: 2, character: 7, title: 'Inline y' })
    expect(applied.text).toBe('Applied "Inline y": 1 edit in 1 file.\na.ts  (1)\nThe server also attached a command to this action; it was not run.')
    expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('const x = 1\nconst z = 2\n')
  })

  it('refuses a missing, blocked, or empty action, a wrong result kind, and a call without a workspace', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.ts'), 'const x = 1\n')
    let answer: LspQueryResult = actions(root, [])
    const { ctx } = await setup(root, () => answer)
    expect((await call(ctx, root, { file_path: 'a.ts', line: 1, character: 1 })).text).toBe('No code actions at that position.')
    expect((await call(ctx, root, { file_path: 'a.ts', line: 1, character: 1, title: 'Fix' })).text).toContain('offers no action titled "Fix"')
    answer = actions(root, [{ title: 'Fix', preferred: false, command: true }])
    expect((await call(ctx, root, { file_path: 'a.ts', line: 1, character: 1, title: 'Fix' })).text).toContain('"Fix" cannot be applied: it runs a server command')
    answer = actions(root, [{ title: 'Fix', preferred: false, command: false }])
    expect((await call(ctx, root, { file_path: 'a.ts', line: 1, character: 1, title: 'Fix' })).text).toContain('"Fix" changes no text')
    answer = { kind: 'hover', hover: null }
    expect((await call(ctx, root, { file_path: 'a.ts', line: 1, character: 1 })).text).toContain('getCodeActions answered with a hover result')
    expect((await call(ctx, null, { file_path: 'a.ts', line: 1, character: 1 })).text).toContain('requires a session workspace cwd')
  })

  it('presents list and apply calls', async () => {
    const root = await tempRoot()
    const { ctx } = await setup(root, () => actions(root, []))
    const tool = ctx.tools.get('lsp_code_action')
    expect(tool?.presentCall?.({ file_path: 'a.ts', line: 3, character: 4 })).toMatchObject({ kind: 'read', title: 'Code actions at a.ts:3:4' })
    expect(tool?.presentCall?.({ file_path: 'a.ts', line: 3, character: 4, title: 'Fix' })).toMatchObject({ kind: 'edit', title: 'Apply "Fix" at a.ts:3:4' })
  })
})

describe('code action helpers', () => {
  it('validates arguments', () => {
    expect(parseCodeActionArgs({ file_path: 'a.ts', line: 2, character: 3 })).toEqual({ filePath: 'a.ts', position: { line: 1, character: 2 }, preview: false })
    expect(parseCodeActionArgs({ file_path: 'a.ts', line: 1, character: 1, title: 'Fix', preview: true })).toMatchObject({ title: 'Fix', preview: true })
    expect(() => parseCodeActionArgs({ file_path: ' ', line: 1, character: 1 })).toThrow(/file_path/)
    expect(() => parseCodeActionArgs({ file_path: 'a.ts', line: 1, character: 1, title: ' ' })).toThrow(/title/)
    expect(() => parseCodeActionArgs({ file_path: 'a.ts', line: 0, character: 1 })).toThrow(/line/)
    expect(() => parseCodeActionArgs({ file_path: 'a.ts', line: 1, character: 1.5 })).toThrow(/character/)
  })

  it('names why an action is blocked and formats sparse values', () => {
    expect(blockedReason({ title: 't', preferred: false, command: true, changes: [] })).toBeUndefined()
    expect(formatCodeAction({ mode: 'list' })).toBe('No code actions at that position.')
    expect(formatCodeAction({ mode: 'list', actions: [{ title: 'Only', preferred: false }] })).toBe('1 code action:\n1. Only\nPass title with the exact text of one to apply it.')
    expect(formatCodeAction({ mode: 'apply' })).toBe('Applied "": 0 edits in 0 files.')
    expect(formatCodeAction({ mode: 'apply', title: 'Two', files: [{ path: 'a.ts', edits: 2 }, { path: 'b.ts', edits: 1 }] }))
      .toBe('Applied "Two": 3 edits in 2 files.\na.ts  (2)\nb.ts  (1)')
  })
})
