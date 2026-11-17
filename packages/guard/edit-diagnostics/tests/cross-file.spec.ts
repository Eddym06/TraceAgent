import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId, type SessionEvent } from '@eddym06/traceagent-session'
import { defineContentToolFixture } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import Lsp, { LspProviderId } from '@eddym06/traceagent-lsp'
import * as EditDiagnostics from '@eddym06/traceagent-edit-diagnostics'
import type { Config } from '@eddym06/traceagent-edit-diagnostics'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** A workspace with a package.json and the given files, an agent loop, the guard, and a fixture `edit` tool. */
async function harness(files: Record<string, string>, config: Config = {}): Promise<{ ctx: Context; workspace: string }> {
  const workspace = await mkdtemp(join(tmpdir(), 'edit-diagnostics-cross-'))
  roots.push(workspace)
  await writeFile(join(workspace, 'package.json'), '{}')
  for (const [name, text] of Object.entries(files)) await writeFile(join(workspace, name), text)
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(EditDiagnostics, config)
  ctx.tools.register(defineContentToolFixture({
    name: 'edit',
    description: 'writes a file',
    parameters: { file_path: { type: 'string', required: true }, content: { type: 'string', required: true } },
    async execute(args: { file_path: string; content: string }) {
      await writeFile(join(workspace, args.file_path), args.content)
      return [{ type: 'text', text: 'ok' }]
    },
  }))
  return { ctx, workspace }
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status: st }) => { if (s === agent && st === 'idle') { d(); resolve() } }) })
}

async function run(ctx: Context, workspace: string, script: ConstructorParameters<typeof MockAdapter>[0], id: string): Promise<Agent> {
  ctx.llm.registerAdapter(['mock'], new MockAdapter(script))
  const agent = await ctx.agentLoop.create(SessionId(id), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  return agent
}

function notices(agent: Agent): string[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'plugin')
    .map(e => e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'))
}

const LIB = 'export const a = 1\nexport const b = 2\nexport function f(x: number) { return x }\n'
const USE = "import { a, b, f } from './lib'\nexport const total = a + b + f(1)\nexport const label = 'x'\n"

describe('imports and importers without a language server', () => {
  it('steers when an edit removes an export that another file still imports', async () => {
    const { ctx, workspace } = await harness({ 'lib.ts': LIB, 'use.ts': USE })
    const agent = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'lib.ts', content: 'export const a = 1\nexport function f(x: number) { return x }\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'removed-export')
    const found = notices(agent)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('use.ts')
    expect(found[0]).toContain("1:1 imports 'b' from './lib', which no longer exports it")
  })

  it('stays silent when the same turn also updates the importer', async () => {
    const { ctx, workspace } = await harness({ 'lib.ts': LIB, 'use.ts': USE })
    const agent = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'lib.ts', content: 'export const a = 1\nexport function f(x: number) { return x }\n' }),
      toolCallResponse('c2', 'edit', { file_path: 'use.ts', content: "import { a, f } from './lib'\nexport const total = a + f(1)\n" }),
      textResponse('done'),
    ], 'updated-importer')
    expect(notices(agent)).toEqual([])
  })

  it('steers when an edit adds an import that does not resolve', async () => {
    const { ctx, workspace } = await harness({ 'lib.ts': LIB })
    const agent = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'lib.ts', content: `import './missing'\n${LIB}` }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'unresolved-import')
    expect(notices(agent)[0]).toContain("import './missing' does not resolve to a file")
  })

  it('can be switched off with crossFile: false', async () => {
    const { ctx, workspace } = await harness({ 'lib.ts': LIB, 'use.ts': USE }, { crossFile: false })
    const agent = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'lib.ts', content: 'export const a = 1\n' }),
      textResponse('done'),
    ], 'cross-off')
    expect(notices(agent)).toEqual([])
  })
})

describe('language-server errors in importers', () => {
  it('reports an error on a line that uses an export whose signature changed, and ignores other lines', async () => {
    const { ctx, workspace } = await harness({ 'lib.ts': LIB, 'use.ts': USE })
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('fake-ts'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: request => Promise.resolve({
        kind: 'diagnostics' as const,
        diagnostics: request.filePath.endsWith('use.ts')
          ? [
            { range: { start: { line: 1, character: 20 }, end: { line: 1, character: 24 } }, severity: 'error' as const, message: 'Expected 2 arguments, but got 1.', code: '2554' },
            { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 3 } }, severity: 'error' as const, message: 'unrelated old problem', code: '1' },
          ]
          : [],
      }),
    })
    const agent = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'lib.ts', content: 'export const a = 1\nexport const b = 2\nexport function f(x: number, y: number) { return x + y }\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'importer-lsp')
    const found = notices(agent)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('2:21 Expected 2 arguments, but got 1. (2554) — lib.ts changed an export used here')
    expect(found[0]).not.toContain('unrelated old problem')
  })
})

describe('configuration', () => {
  it('rejects non-positive scan limits', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: tmpdir() })
    await expect(ctx.plugin(EditDiagnostics, { scanBudgetMs: 0 })).rejects.toThrow(/scanBudgetMs/)
    await expect(ctx.plugin(EditDiagnostics, { maxImporters: 0 })).rejects.toThrow(/maxImporters/)
  })
})
