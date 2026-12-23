import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createMessage, createSystemMessage, createToolResultMessage, createUserMessage, ToolCallId } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { Session } from '@eddym06/traceagent-session'

const hide = (text: string): string => text.replaceAll('secret', '***')

async function store(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  return ctx
}

/** A session with an open step, which the step-owned events below belong to. */
function started(ctx: Context): Session {
  const session = ctx.sessions.create(SessionId('s'))
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  return session
}

function say(session: Session, text: string): void {
  session.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }), { surfaceOp: 'append' })
}

describe('SessionStore.filterText', () => {
  it('rewrites texts before they enter the log and the model history', async () => {
    const ctx = await store()
    const session = started(ctx)
    say(session, 'a secret before')
    ctx.sessions.filterText(hide)
    say(session, 'a secret after')
    session.append('assistant/message', {
      stream: [], turn: 1, step: 1,
      message: createMessage({
        role: 'assistant', content: [{ type: 'tool-call', id: ToolCallId('secret-call'), name: 'echo', arguments: '{}' }],
        source: { kind: 'model', provider: 'mock', model: 'mock' },
      }),
    }, { surfaceOp: 'append' })
    session.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('secret-call'), name: 'echo', arguments: '{}' })
    session.append('tool/result', {
      turn: 1, step: 1,
      message: createToolResultMessage({ callId: ToolCallId('secret-call'), content: [{ type: 'text', text: 'the secret' }], isError: false }),
    }, { surfaceOp: 'append' })
    const texts = (type: string): string => JSON.stringify(session.snapshotEvents().filter(event => event.type === type))
    // Events already recorded stay as they are.
    expect(texts('user/message')).toContain('a secret before')
    expect(texts('user/message')).toContain('a *** after')
    expect(texts('tool/result')).toContain('the ***')
    // An id is an identity, not a text.
    expect(texts('tool/result')).toContain('secret-call')
    expect(JSON.stringify(session.deriveMessages())).toContain('a *** after')
  })

  it('applies the filters to a text that is only shown, until they are removed', async () => {
    const ctx = await store()
    expect(ctx.sessions.filteredText('a secret')).toBe('a secret')
    const remove = ctx.sessions.filterText(hide)
    ctx.sessions.filterText(text => text.toUpperCase())
    expect(ctx.sessions.filteredText('a secret')).toBe('A ***')
    remove()
    expect(ctx.sessions.filteredText('a secret')).toBe('A SECRET')
  })

  it('records what the model and the harness itself wrote verbatim', async () => {
    const ctx = await store()
    ctx.sessions.filterText(hide)
    const session = started(ctx)
    session.append('system/message', { turn: 1, step: 1, message: createSystemMessage('a secret rule', 'fixture') }, { surfaceOp: 'append' })
    const args = '{"text":"secret"}'
    session.append('assistant/message', {
      stream: [], turn: 1, step: 1,
      message: createMessage({
        role: 'assistant', content: [{ type: 'text', text: 'my secret' }, { type: 'tool-call', id: ToolCallId('c'), name: 'echo', arguments: args }],
        source: { kind: 'model', provider: 'mock', model: 'mock' },
      }),
    }, { surfaceOp: 'append' })
    session.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('c'), name: 'echo', arguments: args })
    expect(JSON.stringify(session.snapshotEvents())).not.toContain('***')
  })

  it('applies every filter in order and stops with its disposer', async () => {
    const ctx = await store()
    const session = ctx.sessions.create(SessionId('s'))
    const remove = ctx.sessions.filterText(hide)
    ctx.sessions.filterText(text => text.replaceAll('***', '[hidden]'))
    say(session, 'one secret')
    remove()
    say(session, 'two secret')
    const log = JSON.stringify(session.snapshotEvents())
    expect(log).toContain('one [hidden]')
    expect(log).toContain('two secret')
  })
})
