import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import LlmRuntime, { createUserMessage } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import AgentRegistry from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { rewindSeqOf } from '../src/rewind.ts'
import { MockAdapter, textResponse } from './mock-adapter.ts'

describe('rewindSeqOf', () => {
  it('reads the position only from a user prompt that asks to run again', () => {
    const content = [{ type: 'text' as const, text: 'x' }]
    expect(rewindSeqOf(undefined)).toBeUndefined()
    expect(rewindSeqOf(createUserMessage({ content, source: { kind: 'user' } }))).toBeUndefined()
    expect(rewindSeqOf(createUserMessage({ content, source: { kind: 'user', rewindSeq: 2 } as never }))).toBe(2)
    expect(rewindSeqOf(createUserMessage({ content, source: { kind: 'plugin', plugin: 'x' } }))).toBeUndefined()
  })
})

describe('running a turn again', () => {
  it('drops the earlier turn and every later one from the model history, keeping the log', async () => {
    const adapter = new MockAdapter([textResponse('one'), textResponse('two'), textResponse('again')])
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: 'persona' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(AgentLoop, { agents: [] })
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = await ctx.agentLoop.create(SessionId('rewind'), { provider: 'mock', model: 'mock' })
    const idle = (): Promise<void> => new Promise((resolve) => {
      const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
        if (subject !== agent || status !== 'idle') return
        dispose()
        resolve()
      })
    })
    const startOfTurn = (turn: number): number =>
      agent.session.snapshotEvents().find(event => event.type === 'turn/start' && event.data.turn === turn)!.seq
    const send = async (text: string, rewindSeq?: number): Promise<void> => {
      const settled = idle()
      agent.followup(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'user', ...rewindSeq === undefined ? {} : { rewindSeq } } as never,
      }))
      await settled
    }
    await send('first')
    await send('second')
    await send('first, again', startOfTurn(1))

    const texts = adapter.requests.at(-1)!.messages
      .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []))
    expect(texts).toContain('first, again')
    expect(texts).not.toContain('first')
    expect(texts).not.toContain('one')
    expect(texts).not.toContain('second')
    expect(texts.join('\n')).toContain('persona')
    const logged = agent.session.snapshotEvents().filter(event => event.type === 'user/message')
    expect(logged.length).toBeGreaterThanOrEqual(3)
    await ctx.fiber.dispose()
  })
})
