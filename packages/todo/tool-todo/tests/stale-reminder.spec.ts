import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId, type SessionEvent } from '@eddym06/traceagent-session'
import { defineContentToolFixture } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import * as ToolTodo from '@eddym06/traceagent-tool-todo'
import type { Config } from '@eddym06/traceagent-tool-todo'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * Behavior suite for the stale-list reminder, driven through a real agent loop against a scripted mock model:
 * when it fires, what resets it, its cap, the off switches, and the fail-loud configuration.
 */

async function harness(config: Partial<Config> = {}): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(ToolTodo, { allowParallelInProgress: false, ...config })
  ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'p', parameters: {}, async execute() { return [{ type: 'text', text: 'ok' }] } }))
  return ctx
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status }) => { if (s === agent && status === 'idle') { d(); resolve() } }) })
}

/** Plugin notices in the agent's log, as text with their summary. */
function reminders(agent: Agent): { text: string; summary: unknown }[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'plugin')
    .map(e => ({
      text: e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'),
      summary: (e.data.source as { summary?: unknown }).summary,
    }))
}

const probes = (count: number, from = 0) => Array.from({ length: count }, (_, i) => toolCallResponse(`p${from + i}`, 'probe', { n: from + i }))
const plan = toolCallResponse('plan', 'todo_write', { todos: [{ content: 'build the engine', status: 'in_progress' }, { content: 'write the tests', status: 'pending' }] })

async function run(ctx: Context, script: ReturnType<typeof textResponse>[], name: string): Promise<Agent> {
  ctx.llm.registerAdapter(['mock'], new MockAdapter(script))
  const agent = await ctx.agentLoop.create(SessionId(name), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  return agent
}

describe('stale todo list reminder', () => {
  it('reminds once after 8 calls with no update, naming the open task', async () => {
    const ctx = await harness()
    const agent = await run(ctx, [plan, ...probes(8), textResponse('done')], 'stale-1')

    const found = reminders(agent)
    expect(found).toHaveLength(1)
    expect(found[0]!.text).toContain('has not changed in 8 tool calls')
    expect(found[0]!.text).toContain('in progress: t1 "build the engine"')
    expect(found[0]!.text).toContain('todo_write')
    expect(found[0]!.summary).toBe('todo list stale after 8 calls')
  })

  it('stays silent below the threshold and when no list exists', async () => {
    const quiet = await harness()
    expect(reminders(await run(quiet, [plan, ...probes(7), textResponse('done')], 'stale-2'))).toEqual([])
    const noList = await harness()
    expect(reminders(await run(noList, [...probes(12), textResponse('done')], 'stale-3'))).toEqual([])
  })

  it('a todo_write restarts the count, so a model that keeps its list current is never reminded', async () => {
    const ctx = await harness()
    const update = (n: number) => toolCallResponse(`u${n}`, 'todo_write', { update: [{ id: 't1', status: 'in_progress' }] })
    const agent = await run(ctx, [plan, ...probes(7), update(1), ...probes(7, 7), update(2), textResponse('done')], 'stale-4')
    expect(reminders(agent)).toEqual([])
  })

  it('stays silent once every task is completed', async () => {
    const ctx = await harness()
    const finish = toolCallResponse('fin', 'todo_write', { update: [{ id: 't1', status: 'completed' }, { id: 't2', status: 'completed' }] })
    const agent = await run(ctx, [plan, finish, ...probes(12), textResponse('done')], 'stale-5')
    expect(reminders(agent)).toEqual([])
  })

  it('reminds again after another stretch, up to the cap, then leaves the model alone', async () => {
    const ctx = await harness({ staleAfterCalls: 3, maxStaleReminders: 2 })
    const agent = await run(ctx, [plan, ...probes(12), textResponse('done')], 'stale-6')
    expect(reminders(agent)).toHaveLength(2)
  })

  it('a user message restarts the cap', async () => {
    const ctx = await harness({ staleAfterCalls: 3, maxStaleReminders: 1 })
    // The list is cleared when a turn starts, so the second turn plans again before its calls go stale.
    const secondPlan = toolCallResponse('plan2', 'todo_write', { todos: [{ content: 'next job', status: 'in_progress' }] })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([plan, ...probes(6), textResponse('first'), secondPlan, ...probes(3, 6), textResponse('second')]))
    const agent = await ctx.agentLoop.create(SessionId('stale-7'), { provider: 'mock', model: 'mock' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'one' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(reminders(agent)).toHaveLength(1)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'two' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(reminders(agent)).toHaveLength(2)
  })

  it('is off when staleAfterCalls or maxStaleReminders is 0', async () => {
    const offCalls = await harness({ staleAfterCalls: 0 })
    expect(reminders(await run(offCalls, [plan, ...probes(20), textResponse('done')], 'stale-8'))).toEqual([])
    const offMax = await harness({ maxStaleReminders: 0 })
    expect(reminders(await run(offMax, [plan, ...probes(20), textResponse('done')], 'stale-9'))).toEqual([])
  })

  it('honours a lower configured threshold', async () => {
    const ctx = await harness({ staleAfterCalls: 2 })
    const agent = await run(ctx, [plan, ...probes(2), textResponse('done')], 'stale-10')
    expect(reminders(agent)[0]?.text).toContain('has not changed in 2 tool calls')
  })

  it('fails loud at load on a count that is not an integer of at least 0', async () => {
    await expect(harness({ staleAfterCalls: -1 })).rejects.toThrow(/staleAfterCalls/)
    await expect(harness({ maxStaleReminders: 1.5 })).rejects.toThrow(/maxStaleReminders/)
  })
})
