import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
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
import type { LspDiagnostic } from '@eddym06/traceagent-lsp'
import * as EditDiagnostics from '@eddym06/traceagent-edit-diagnostics'
import type { Config } from '@eddym06/traceagent-edit-diagnostics'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** Boot the agent loop, a real local filesystem in a temp workspace, the guard, and a fixture `edit` tool that writes whole files. */
async function harness(config: Config = {}): Promise<{ ctx: Context; workspace: string }> {
  const workspace = await mkdtemp(join(tmpdir(), 'edit-diagnostics-'))
  roots.push(workspace)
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

async function run(
  ctx: Context,
  workspace: string,
  script: ConstructorParameters<typeof MockAdapter>[0],
  id: string,
): Promise<{ agent: Agent; adapter: MockAdapter }> {
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(SessionId(id), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  return { agent, adapter }
}

/** The text of every plugin-injected user message in the agent's log. */
function notices(agent: Agent): string[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'plugin')
    .map(e => e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'))
}

describe('syntax check at the end of the turn', () => {
  it('steers the model once when an edit leaves a file that does not parse, then lets it stop', async () => {
    const { ctx, workspace } = await harness({ afterEachEdit: false })
    const { agent, adapter } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'bad.ts', content: 'export const a = (\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'syntax-new')

    const found = notices(agent)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('introduced errors')
    expect(found[0]).toContain('bad.ts')
    expect(found[0]).toContain('syntax:')
    expect(adapter.requests).toHaveLength(3)
    expect(JSON.stringify(adapter.requests[2])).toContain('introduced errors')
  })

  it('stays silent for a file that already had the same syntax error', async () => {
    const { ctx, workspace } = await harness()
    await writeFile(join(workspace, 'old.ts'), 'export const a = (\n')
    const { agent, adapter } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'old.ts', content: 'export const a = (\nexport const b = 1\n'.replace('export const b = 1\n', '') + '\n' }),
      textResponse('done'),
    ], 'syntax-old')

    expect(notices(agent)).toEqual([])
    expect(adapter.requests).toHaveLength(2)
  })

  it('stays silent when the edit leaves a valid file, including a tsconfig with comments', async () => {
    const { ctx, workspace } = await harness()
    const { agent, adapter } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'ok.ts', content: 'export const a: number = 1\n' }),
      toolCallResponse('c2', 'edit', { file_path: 'tsconfig.json', content: '{ // comment\n "a": 1 }\n' }),
      textResponse('done'),
    ], 'syntax-valid')
    expect(notices(agent)).toEqual([])
    expect(adapter.requests).toHaveLength(3)
  })

  it('reports invalid JSON that a strict parser rejects', async () => {
    const { ctx, workspace } = await harness()
    const second = await run(ctx, workspace, [
      toolCallResponse('c3', 'edit', { file_path: 'data.json', content: '{ "a": 1,, }\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'syntax-json')
    expect(notices(second.agent)[0]).toContain('invalid JSON')
    expect(await readFile(join(workspace, 'data.json'), 'utf8')).toContain(',,')
  })
})

describe('language-server diagnostics', () => {
  /** Mount a fake `.ts` provider that reports the given diagnostics for every file. */
  async function withProvider(ctx: Context, diagnostics: LspDiagnostic[]): Promise<void> {
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('fake-ts'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: async () => ({ kind: 'diagnostics', diagnostics }),
    })
  }
  const error = (line: number, message: string): LspDiagnostic => ({
    range: { start: { line, character: 2 }, end: { line, character: 5 } },
    severity: 'error',
    message,
    code: 'TS2322',
  })

  it('reports a first-seen type error near the edit and ignores one far from it', async () => {
    const { ctx, workspace } = await harness({ afterEachEdit: false })
    const lines = Array.from({ length: 30 }, (_, index) => `export const v${String(index)} = ${String(index)}`)
    await writeFile(join(workspace, 'types.ts'), `${lines.join('\n')}\n`)
    await withProvider(ctx, [error(0, 'old problem at the top'), error(14, 'Type string is not assignable to number')])
    const edited = [...lines]
    edited[14] = 'export const v14 = "x"'
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'types.ts', content: `${edited.join('\n')}\n` }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'lsp-region')

    const found = notices(agent)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('15:3 Type string is not assignable to number (TS2322)')
    expect(found[0]).not.toContain('old problem')
  })

  it('does not repeat an error the previous check already reported', async () => {
    const { ctx, workspace } = await harness({ afterEachEdit: false })
    await writeFile(join(workspace, 'again.ts'), 'export const a = 1\n')
    await withProvider(ctx, [error(0, 'still wrong')])
    const first = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'again.ts', content: 'export const a = 2\n' }),
      textResponse('done'),
      toolCallResponse('c2', 'edit', { file_path: 'again.ts', content: 'export const a = 3\n' }),
      textResponse('done again'),
    ], 'lsp-repeat')
    expect(notices(first.agent)).toHaveLength(1)
  })

  it('ignores warnings and a provider that fails', async () => {
    const { ctx, workspace } = await harness()
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('broken-ts'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: () => Promise.reject(new Error('server crashed')),
    })
    const { agent, adapter } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'x.ts', content: 'export const a = 1\n' }),
      textResponse('done'),
    ], 'lsp-failure')
    expect(notices(agent)).toEqual([])
    expect(adapter.requests).toHaveLength(2)
  })
})

describe('check after each edit', () => {
  const AFTER = 'This edit introduced errors'

  /** Register a tool that writes through the filesystem seam, so its writes carry the call as their actor. */
  function seamTool(ctx: Context, name: string, after?: (path: string) => Promise<void>): void {
    ctx.tools.register(defineContentToolFixture({
      name,
      description: 'writes files through ctx.fs',
      parameters: {
        paths: { type: 'array', required: true, items: { type: 'string' } },
        content: { type: 'string', required: true },
        preview: { type: 'boolean' },
        apply: { type: 'string' },
        fail: { type: 'boolean' },
      },
      async execute(args: { paths: string[]; content: string; fail?: boolean }, exec) {
        const cwd = exec.agent?.session.header.cwd
        for (const path of args.paths) {
          const target = await ctx.fs.resolve(path, { ...cwd === undefined ? {} : { cwd } })
          await ctx.fs.writeText(target, args.content)
          if (after !== undefined) await after(ctx.fs.processPath(target))
        }
        if (args.fail === true) throw new Error('tool failed after writing')
        return [{ type: 'text', text: 'ok' }]
      },
    }))
  }

  it('attaches a syntax error to the call that made it, before the model edits again', async () => {
    const { ctx, workspace } = await harness()
    const { agent, adapter } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'bad.ts', content: 'export const a = (\n' }),
      toolCallResponse('c2', 'edit', { file_path: 'bad.ts', content: 'export const a = 1\n' }),
      textResponse('done'),
    ], 'after-syntax')

    const found = notices(agent)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(AFTER)
    expect(found[0]).toContain('syntax:')
    expect(JSON.stringify(adapter.requests[1])).toContain(AFTER)
    expect(adapter.requests).toHaveLength(3)
  })

  it('checks files a tool changed without naming them, and skips a tool not watched', async () => {
    const { ctx, workspace } = await harness({ tools: ['ast_replace'] })
    seamTool(ctx, 'ast_replace')
    seamTool(ctx, 'other_writer')
    await mkdir(join(workspace, 'src'))
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c1', 'ast_replace', { paths: ['src/a.json'], content: '{ "a": 1,, }\n' }),
      toolCallResponse('c2', 'other_writer', { paths: ['src/b.json'], content: '{ "b": 1,, }\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'after-seam')

    const found = notices(agent)
    expect(found[0]).toContain(AFTER)
    expect(found[0]).toContain('a.json')
    expect(found.join('\n')).not.toContain('b.json')
    // The end-of-turn check also covers the file the arguments did not name.
    expect(found[1]).toContain('Fix them before finishing')
    expect(found[1]).toContain('a.json')
  })

  it('skips a preview, a failed call, and a file the call left unchanged', async () => {
    const { ctx, workspace } = await harness({ tools: ['ast_replace', 'codemod'] })
    seamTool(ctx, 'ast_replace')
    seamTool(ctx, 'codemod')
    await writeFile(join(workspace, 'same.json'), '{ "a": 1,, }\n')
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c0', 'codemod', { paths: ['q.json'], content: '{ ,, }\n' }),
      toolCallResponse('c0b', 'codemod', { paths: ['ok.json'], content: '{}\n', apply: 'id' }),
      toolCallResponse('c1', 'ast_replace', { paths: ['p.json'], content: '{ ,, }\n', preview: true }),
      toolCallResponse('c2', 'ast_replace', { paths: ['f.json'], content: '{ ,, }\n', fail: true }),
      toolCallResponse('c3', 'ast_replace', { paths: ['same.json'], content: '{ "a": 1,, }\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'after-skips')

    expect(notices(agent).filter(text => text.includes(AFTER))).toEqual([])
  })

  it('treats a file it cannot read after the call as nothing to report', async () => {
    const { ctx, workspace } = await harness({ tools: ['ast_replace'] })
    seamTool(ctx, 'ast_replace', async (path) => {
      await unlink(path)
      await symlink(path, path)
    })
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c1', 'ast_replace', { paths: ['loop.json'], content: '{ ,, }\n' }),
      textResponse('done'),
    ], 'after-unreadable')
    expect(notices(agent)).toEqual([])
  })

  it('reports a new language-server error once, and not again while it stays', async () => {
    const { ctx, workspace } = await harness()
    await writeFile(join(workspace, 'types.ts'), 'export const a = 1\n')
    await ctx.plugin(Lsp)
    ctx.lsp.registerProvider({
      id: LspProviderId('fake-ts'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: async () => ({
        kind: 'diagnostics',
        diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 'error', message: 'bad type' }],
      }),
    })
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'types.ts', content: 'export const a: number = "x"\n' }),
      toolCallResponse('c2', 'edit', { file_path: 'types.ts', content: 'export const a: number = "y"\n' }),
      textResponse('done'),
      textResponse('fixed'),
    ], 'after-lsp')

    const after = notices(agent).filter(text => text.includes(AFTER))
    expect(after).toHaveLength(1)
    expect(after[0]).toContain('1:1 bad type')
  })

  it('reports nothing for a clean edit and no language server', async () => {
    const { ctx, workspace } = await harness()
    const { agent } = await run(ctx, workspace, [
      toolCallResponse('c1', 'edit', { file_path: 'notes.md', content: '# notes\n' }),
      textResponse('done'),
    ], 'after-clean')
    expect(notices(agent)).toEqual([])
  })
})

describe('configuration', () => {
  it('fails loud on a non-positive limit', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: tmpdir() })
    await expect(ctx.plugin(EditDiagnostics, { maxFiles: 0 })).rejects.toThrow(/maxFiles/)
  })
})
