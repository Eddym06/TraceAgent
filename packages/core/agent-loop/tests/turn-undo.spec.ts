/**
 * Coverage for the additive `undo` field on turn boundaries and the
 * `agent/turn-ending` sealing dispatch. The checkpoint owner supplies both;
 * the loop only projects them into the logged boundaries.
 */

import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry, { type Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import LlmRuntime, { createUserMessage } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { WorkspaceTurnCheckpoint } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { MockAdapter, textResponse } from './mock-adapter.ts'

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') { dispose(); resolve() }
    })
  })
}

async function harness(): Promise<{ ctx: Context; agent: Agent }> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('done')]))
  const agent = await ctx.agentLoop.create(SessionId('undo-boundaries'), { provider: 'mock', model: 'mock' })
  return { ctx, agent }
}

describe('turn boundary undo projection', () => {
  it('logs tracking at start and the sealed state at end, then releases the checkpoint', async () => {
    const { ctx, agent } = await harness()
    let released = false
    const checkpoint: WorkspaceTurnCheckpoint = {
      rewindable: false,
      undo: { journalTurn: 1, state: 'tracking' },
      assertHealthy() {},
      release: async () => { released = true },
    }
    ctx.on('agent/workspace-checkpoint', async () => checkpoint)
    ctx.on('agent/turn-ending', ({ checkpoint: ending }) => {
      if (ending !== undefined) {
        ending.undo = { journalTurn: 1, state: 'partial', reasons: ['unattributed-mutation'] }
      }
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const events = agent.session.snapshotEvents()
    const start = events.find(event => event.type === 'turn/start')
    const end = events.find(event => event.type === 'turn/end')
    expect(start?.data).toMatchObject({ rewindable: false, undo: { journalTurn: 1, state: 'tracking' } })
    expect(end?.data).toMatchObject({
      rewindable: false,
      undo: { journalTurn: 1, state: 'partial', reasons: ['unattributed-mutation'] },
    })
    expect(released).toBe(true)
    await ctx.fiber.dispose()
  })

  it('omits undo when the checkpoint does not provide one', async () => {
    const { ctx, agent } = await harness()
    const checkpoint: WorkspaceTurnCheckpoint = {
      rewindable: true,
      manifestId: 'manifest-1',
      nonRewindableReasons: ['node-modules-excluded'],
      assertHealthy() {},
      release: async () => {},
    }
    ctx.on('agent/workspace-checkpoint', async () => checkpoint)

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const events = agent.session.snapshotEvents()
    expect(events.find(event => event.type === 'turn/start')?.data).toMatchObject({
      rewindable: true,
      checkpointManifestId: 'manifest-1',
      nonRewindableReasons: ['node-modules-excluded'],
    })
    expect(events.find(event => event.type === 'turn/start')?.data.undo).toBeUndefined()
    expect(events.find(event => event.type === 'turn/end')?.data.undo).toBeUndefined()
    await ctx.fiber.dispose()
  })
})
