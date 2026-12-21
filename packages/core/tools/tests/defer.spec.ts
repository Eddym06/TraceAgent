import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createScope } from '@eddym06/traceagent-scope'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { ENABLE_TOOLS_NAME } from '@eddym06/traceagent-tools'
import type { ToolDefinition } from '@eddym06/traceagent-tools'
import { deferredSummary } from '../src/defer.ts'
import type { Agent } from '@eddym06/traceagent-agent'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { SessionId } from '@eddym06/traceagent-session'

const signal = new AbortController().signal

interface MockSessionEvent {
  type: string
  data: unknown
  options: unknown
}

async function mount(defer: string[] = []): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, { defer })
  return ctx
}

async function mintAgent(ctx: Context, id: string): Promise<{ agent: Agent; events: MockSessionEvent[]; ctx: Context }> {
  const events: MockSessionEvent[] = []
  const agent = {
    id: id as SessionId,
    session: {
      append(type: string, data: unknown, options?: unknown) {
        events.push({ type, data, options })
      },
    },
  } as unknown as Agent
  let scopeCtx!: Context
  await ctx.plugin(Object.assign((inner: Context) => {
    scopeCtx = createScope(inner, agent).ctx
  }, { inject: ['tools', 'systemPrompt'] }))
  return { agent, events, ctx: scopeCtx }
}

function makeTool(name: string, description: string): ToolDefinition {
  return {
    name,
    description,
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value as string }],
    },
    execute: (): Promise<string> => Promise.resolve(`ran:${name}`),
  }
}

describe('deferred tool loading', () => {
  it('formats compact one-line summaries for enable_tools', () => {
    expect(deferredSummary('')).toBe('(no description)')
    expect(deferredSummary('First sentence. Second sentence is ignored.')).toBe('First sentence.')
    expect(deferredSummary('A'.repeat(150), 20)).toBe(`${'A'.repeat(19)}…`)
  })

  it('omits deferred tools from schemas until activated and keeps core order fixed', async () => {
    const ctx = await mount(['extra_a', 'extra_b'])
    ctx.tools.register(makeTool('core_read', 'Read a file.'))
    ctx.tools.register(makeTool('extra_a', 'Analyze a binary file. More detail follows.'))
    ctx.tools.register(makeTool('extra_b', 'Run a CI diagnosis.'))
    ctx.tools.register(makeTool('core_write', 'Write a file.'))

    const alice = await mintAgent(ctx, 'alice')
    const bob = await mintAgent(ctx, 'bob')

    const initialNames = ctx.tools.schemas(alice.agent).map(s => s.name)
    expect(initialNames).toEqual(['core_read', 'core_write', ENABLE_TOOLS_NAME])

    const enableSchema = ctx.tools.schemas(alice.agent).find(s => s.name === ENABLE_TOOLS_NAME)!
    expect(enableSchema.description).toContain('- extra_a: Analyze a binary file.')
    expect(enableSchema.description).toContain('- extra_b: Run a CI diagnosis.')

    // Direct execution before enabling fails with an actionable hint.
    const denied = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-denied'),
      name: 'extra_a',
      arguments: {},
      agent: alice.agent,
    })
    expect(denied.isError).toBe(true)
    expect(denied.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining(`call \`${ENABLE_TOOLS_NAME}\``) as string,
    })

    const onChange = vi.fn()
    ctx.on('tools/change', onChange)

    // Activate extra_b for Alice only.
    const enabled = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-enable'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['extra_b', 'extra_b'] },
      agent: alice.agent,
    })
    expect(enabled.isError).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(alice.events).toEqual([
      { type: 'tool/activated', data: { names: ['extra_b'] }, options: { ignorable: true } },
    ])

    // Core prefix stays first; activated deferred tool appends after it.
    expect(ctx.tools.schemas(alice.agent).map(s => s.name)).toEqual([
      'core_read',
      'core_write',
      'extra_b',
      ENABLE_TOOLS_NAME,
    ])
    // Bob's scope is unaffected.
    expect(ctx.tools.schemas(bob.agent).map(s => s.name)).toEqual([
      'core_read',
      'core_write',
      ENABLE_TOOLS_NAME,
    ])

    // Now Alice can execute extra_b.
    const ran = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-run'),
      name: 'extra_b',
      arguments: {},
      agent: alice.agent,
    })
    expect(ran.isError).toBe(false)
    expect(ran.content[0]).toMatchObject({ type: 'text', text: 'ran:extra_b' })

    // Re-enabling an already-active tool reports alreadyActive and emits no new event.
    const again = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-again'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['extra_b'] },
      agent: alice.agent,
    })
    expect(again.isError).toBe(false)
    expect(again.content[0]).toMatchObject({ type: 'text', text: 'Already enabled: extra_b.' })
    expect(alice.events).toHaveLength(1)

    // Enabling the last deferred tool hides enable_tools itself.
    await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-last'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['extra_a'] },
      agent: alice.agent,
    })
    expect(ctx.tools.schemas(alice.agent).map(s => s.name)).toEqual([
      'core_read',
      'core_write',
      'extra_a',
      'extra_b',
    ])
  })

  it('rejects reserved enable_tools name in register and restrict', async () => {
    const ctx = await mount(['extra_a'])
    expect(() => ctx.tools.register(makeTool(ENABLE_TOOLS_NAME, 'shadow'))).toThrow(/reserved/)
    const alice = await mintAgent(ctx, 'alice')
    expect(() => alice.ctx.tools.restrict({ deny: [ENABLE_TOOLS_NAME] })).toThrow(/reserved/)
  })

  it('rejects empty, unscoped, and unknown enable_tools requests', async () => {
    const ctx = await mount(['extra_a'])
    ctx.tools.register(makeTool('extra_a', 'Analyze.'))
    const alice = await mintAgent(ctx, 'alice')

    const unscoped = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-unscoped'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['extra_a'] },
    })
    expect(unscoped.isError).toBe(true)

    const empty = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-empty'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: [] },
      agent: alice.agent,
    })
    expect(empty.isError).toBe(true)

    const unknown = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-unknown'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['missing'] },
      agent: alice.agent,
    })
    expect(unknown.isError).toBe(true)
    expect(unknown.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringContaining('available deferred tools: extra_a') as string,
    })
  })

  it('replays persisted tool/activated events once when a session resumes', async () => {
    const ctx = await mount(['extra_a', 'extra_b'])
    ctx.tools.register(makeTool('core_read', 'Read a file.'))
    ctx.tools.register(makeTool('extra_a', 'Analyze a binary file.'))
    ctx.tools.register(makeTool('extra_b', 'Run a CI diagnosis.'))

    const snapshotEvents = vi.fn(() => [
      { type: 'message/user', data: {} },
      { type: 'tool/activated', data: { names: ['extra_b', 'not_deferred', 42] } },
      { type: 'tool/activated', data: null },
    ])
    const resumed = {
      id: 'resumed' as SessionId,
      session: {
        append: vi.fn(),
        snapshotEvents,
      },
    } as unknown as Agent
    await ctx.plugin(Object.assign((inner: Context) => {
      createScope(inner, resumed)
    }, { inject: ['tools', 'systemPrompt'] }))

    expect(ctx.tools.schemas(resumed).map(s => s.name)).toEqual([
      'core_read',
      'extra_b',
      ENABLE_TOOLS_NAME,
    ])
    // Second read uses the hydrated WeakSet without rescanning session events.
    expect(ctx.tools.schemas(resumed).map(s => s.name)).toEqual([
      'core_read',
      'extra_b',
      ENABLE_TOOLS_NAME,
    ])
    expect(snapshotEvents).toHaveBeenCalledTimes(1)
  })

  it('defers preset/scope-local tools listed in Config.defer and activates them after core', async () => {
    const ctx = await mount(['browser_cdp'])
    ctx.tools.register(makeTool('core_read', 'Read a file.'))
    const alice = await mintAgent(ctx, 'alice')
    alice.ctx.tools.register(makeTool('browser_navigate', 'Open a URL.'))
    alice.ctx.tools.register(makeTool('browser_cdp', 'Send raw CDP command.'))

    expect(ctx.tools.schemas(alice.agent).map(s => s.name)).toEqual([
      'core_read',
      'browser_navigate',
      ENABLE_TOOLS_NAME,
    ])
    const res = await ctx.tools.execute({
      signal,
      callId: ToolCallId('c-cdp'),
      name: ENABLE_TOOLS_NAME,
      arguments: { names: ['browser_cdp'] },
      agent: alice.agent,
    })
    expect(res.isError).toBe(false)
    expect(ctx.tools.schemas(alice.agent).map(s => s.name)).toEqual([
      'core_read',
      'browser_navigate',
      'browser_cdp',
    ])
  })
})
