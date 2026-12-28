import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createScope } from '@eddym06/traceagent-scope'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import { McpSessionGate, serverTools } from '../src/lazy.ts'
import type { McpServerRow } from '../src/types.ts'

const row = (serverName: string, description: string): McpServerRow => ({
  id: `mcp-${serverName}`, serverName, transport: 'stdio', command: 'x', args: [], url: '', envKeys: [], secretNames: [], problem: '', description, toolCount: 0, toolTokens: 0,
})

async function harness() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  for (const name of ['bash', 'mcp__fetch__get', 'mcp__fetch__list', 'mcp__db__query']) {
    ctx.tools.register(defineContentToolFixture({
      name, description: name, parameters: {},
      execute: () => Promise.resolve([{ type: 'text' as const, text: name }]),
    }))
  }
  const agent = { id: 'a1', session: { header: { id: 's1' } } } as { id: string; session: unknown; ctx?: Context }
  await ctx.plugin(Object.assign((inner: Context) => { agent.ctx = createScope(inner, agent).ctx }, { inject: ['tools', 'systemPrompt'] }))
  const rows = [row('fetch', 'Reads web pages.'), row('db', 'Queries the database.')]
  await ctx.plugin(Object.assign((inner: Context) => { new McpSessionGate(inner, () => Promise.resolve(rows)) }, { inject: ['tools'] }))
  ;(ctx as unknown as { emit(name: string, payload: unknown): void }).emit('agent/created', { agent })
  const call = (name: string, args: Record<string, unknown> = {}) => ctx.tools.execute({
    callId: ToolCallId(`c-${name}`), name, arguments: args, agent: agent as never, signal: new AbortController().signal,
  })
  const visible = async () => (await ctx.systemPrompt.assemble({ scope: agent })).tools.map(tool => tool.name).sort()
  return { call, visible }
}

describe('MCP session gate', () => {
  it('groups tools by server', () => {
    expect([...serverTools(['bash', 'mcp__a__x', 'mcp__a__y', 'mcp__b__z']).entries()]).toEqual([['a', ['mcp__a__x', 'mcp__a__y']], ['b', ['mcp__b__z']]])
  })

  it('starts a session with every MCP tool hidden, shows one server after mcp_use, and hides it on release', async () => {
    const { call, visible } = await harness()
    expect(await visible()).not.toContain('mcp__fetch__get')
    expect(await visible()).toContain('bash')

    const used = await call('mcp_use', { server: 'fetch' })
    expect(used.isError).toBe(false)
    expect(await visible()).toEqual(expect.arrayContaining(['mcp__fetch__get', 'mcp__fetch__list']))
    expect(await visible()).not.toContain('mcp__db__query')

    await call('mcp_release', { server: 'fetch' })
    expect(await visible()).not.toContain('mcp__fetch__get')
  })

  it('lists servers with their descriptions and state, and refuses an unknown one', async () => {
    const { call } = await harness()
    const listed = JSON.stringify((await call('mcp_list')).content)
    expect(listed).toContain('fetch [inactive, 2 tools]: Reads web pages.')
    expect((await call('mcp_use', { server: 'nope' })).isError).toBe(true)
  })
})
