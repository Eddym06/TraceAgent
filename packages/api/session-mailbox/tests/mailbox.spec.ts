/** A message between sessions is stored until the receiving log holds it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import SessionMailbox from '../src/index.ts'

const TO = SessionId('peer')
const MAIL = { from: SessionId('me'), to: TO, title: 'Servidor', introduction: 'Te escriben:', text: 'hola' }

let pool: MemoryMediaPool
let contexts: Context[]

/** The receiving agent, with the two pending lists a real one has. */
function receiver() {
  const nextStep: UserMessage[] = []
  const agent = {
    id: TO,
    inbox: {
      nextStep,
      nextTurn: [] as UserMessage[],
      remove: (id: string) => {
        const at = nextStep.findIndex(message => message.id === id)
        return at >= 0 && nextStep.splice(at, 1).length > 0
      },
    },
    steer: vi.fn((message: UserMessage) => { nextStep.push(message) }),
  }
  return agent
}

interface Options {
  readonly agent?: ReturnType<typeof receiver>
  readonly error?: { readonly code: string; readonly message: string } | Error
  readonly events?: readonly object[]
  readonly flush?: () => Promise<void>
}

async function start(options: Options = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const agent = options.agent ?? receiver()
  const live = new Map<string, unknown>([[TO, agent]])
  ctx.provide('agents', { get: (id: string) => live.get(id) } as never)
  if (options.flush !== undefined) ctx.provide('sessionPersistence', { flush: options.flush } as never)
  ctx.provide('sessionController', {
    resolveAgent: async () => options.error === undefined ? { agent } : { error: options.error },
    inspect: async () => ({ events: options.events ?? [] }),
  } as never)
  await ctx.plugin(SessionMailbox)
  const stored = (): number => [...(pool.media.get('session_mailbox')?.tables.get('pending')?.keys() ?? [])].length
  const logged = (message: UserMessage): void => { ctx.emit('session/event', {} as never, { type: 'user/message', data: message } as never) }
  const discarded = (message: UserMessage): void => {
    agent.inbox.remove(message.id)
    ctx.emit('agent/inbox/discarded', { agent, message } as never)
  }
  return { ctx, agent, live, stored, logged, discarded }
}

beforeEach(() => { pool = new MemoryMediaPool(); contexts = [] })
afterEach(async () => {
  vi.useRealTimers()
  for (const ctx of contexts) await ctx.fiber.dispose()
})

const last = (agent: ReturnType<typeof receiver>): UserMessage => {
  const message = agent.steer.mock.lastCall?.[0]
  if (message === undefined) throw new Error('nothing was delivered')
  return message
}

describe('SessionMailbox', () => {
  it('marks the message as an agent\'s and forgets it once the log on disk holds it', async () => {
    const flush = vi.fn(async () => {})
    const { ctx, agent, stored, logged } = await start({ flush })
    await ctx.sessionMailbox.send(MAIL)
    const message = last(agent)
    expect(message).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'Te escriben:' }, { type: 'text', text: 'hola' }], source: { kind: 'agent-message', form: 'relay', senderSessionId: 'me', senderTitle: 'Servidor' } })
    expect(stored()).toBe(1)
    logged(createUserMessage({ content: [], source: { kind: 'user' } }))
    ctx.emit('session/event', {} as never, { type: 'turn/start', data: { turn: 1 } } as never)
    logged(message)
    await vi.waitFor(() => { expect(stored()).toBe(0) })
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('keeps the message while the log is not on disk', async () => {
    const { ctx, agent, stored, logged } = await start({ flush: () => Promise.reject(new Error('disk full')) })
    await ctx.sessionMailbox.send(MAIL)
    logged(last(agent))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(stored()).toBe(1)
  })

  it('reports a session that cannot be opened and stores nothing', async () => {
    const { ctx, stored } = await start({ error: new Error('busy') })
    await expect(ctx.sessionMailbox.send(MAIL)).rejects.toThrow('busy')
    expect(stored()).toBe(0)
  })

  it('delivers after a restart what a closing session discarded', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = await start()
    await first.ctx.sessionMailbox.send(MAIL)
    const sent = last(first.agent)
    first.discarded(sent)
    first.live.delete(TO)
    await vi.advanceTimersByTimeAsync(1000)
    expect(first.stored()).toBe(1)
    await first.ctx.fiber.dispose()

    const second = await start()
    await vi.waitFor(() => { expect(second.agent.steer).toHaveBeenCalledTimes(1) })
    expect(last(second.agent)).toEqual(sent)
    second.logged(sent)
    await vi.waitFor(() => { expect(second.stored()).toBe(0) })
  })

  it('forgets a message the user dropped from an open session, not one that is waiting again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { ctx, agent, stored, discarded } = await start()
    discarded(createUserMessage({ content: [], source: { kind: 'user' } }))
    await ctx.sessionMailbox.send(MAIL)
    const message = last(agent)
    discarded(message)
    agent.inbox.nextStep.push(message)
    await vi.advanceTimersByTimeAsync(1000)
    expect(stored()).toBe(1)
    discarded(message)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => { expect(stored()).toBe(0) })
    // A timer that is still running ends with the service.
    await ctx.sessionMailbox.send(MAIL)
    discarded(last(agent))
  })

  it('does not deliver twice what the log already holds, nor to a deleted session', async () => {
    const first = await start()
    await first.ctx.sessionMailbox.send(MAIL)
    const sent = last(first.agent)
    await first.ctx.fiber.dispose()
    const read = await start({ events: [{ type: 'turn/start', data: {} }, { type: 'user/message', data: sent }] })
    await vi.waitFor(() => { expect(read.stored()).toBe(0) })
    expect(read.agent.steer).not.toHaveBeenCalled()

    await read.ctx.sessionMailbox.send(MAIL)
    await read.ctx.fiber.dispose()
    const busy = await start({ error: { code: 'gateway/internal', message: 'owned by another process' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(busy.stored()).toBe(1)
    await busy.ctx.fiber.dispose()
    const gone = await start({ error: { code: 'session/not-found', message: 'deleted' } })
    await vi.waitFor(() => { expect(gone.stored()).toBe(0) })
  })

  it('waits for the complete application, and says when it did not start', async () => {
    const first = await start()
    await first.ctx.sessionMailbox.send(MAIL)
    await first.ctx.fiber.dispose()
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('loader', { await: () => Promise.reject(new Error('boot failed')) } as never)
    await ctx.plugin(Storage)
    ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
    const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
    ctx.provide('storageDomain', facility)
    const resolveAgent = vi.fn()
    ctx.provide('agents', {} as never)
    ctx.provide('sessionController', { resolveAgent } as never)
    await ctx.plugin(SessionMailbox)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(resolveAgent).not.toHaveBeenCalled()
  })
})
