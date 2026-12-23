import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import Loader from '@eddym06/cordis-plugin-loader'
import { agentEvents } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionLogOffset, SessionId } from '@eddym06/traceagent-session'
import type { SessionEvent, SessionHeader } from '@eddym06/traceagent-session'
import {
  SessionPersistence,
  SessionPersistenceNotFoundError,
  SessionPersistenceRevision,
} from '@eddym06/traceagent-session-persistence'
import type { SessionAccess, SessionHandle, SessionPersistenceSnapshot } from '@eddym06/traceagent-session-persistence'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import AgentMemoryStore from '@eddym06/traceagent-agent-memory/store'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import * as agentMemory from '../src/index.ts'
import { readProfile, setProfileEnabled, setProfileTrait } from '../src/profile.ts'

interface StoredProbeSession {
  readonly header: SessionHeader
  readonly events: SessionEvent[]
}

/** In-memory handle-based persistence, just enough for agent-loop's write path. */
class PersistenceProbe extends SessionPersistence {
  private readonly stored = new Map<string, StoredProbeSession>()

  override async create(header: SessionHeader): Promise<SessionHandle> {
    const entry: StoredProbeSession = { header, events: [] }
    this.stored.set(header.id, entry)
    return this.handle(entry, 'write')
  }

  override async flush(): Promise<void> {}

  override async open(id: SessionId, access: SessionAccess): Promise<SessionHandle> {
    const entry = this.stored.get(id)
    if (entry === undefined) throw new SessionPersistenceNotFoundError(id)
    return this.handle(entry, access)
  }

  override async stat(id: SessionId): Promise<SessionPersistenceSnapshot | undefined> {
    const entry = this.stored.get(id)
    return entry === undefined ? undefined : this.snapshot(entry)
  }

  override async list(): Promise<SessionPersistenceSnapshot[]> {
    return [...this.stored.values()].map(entry => this.snapshot(entry))
  }

  private snapshot(entry: StoredProbeSession): SessionPersistenceSnapshot {
    return {
      header: entry.header,
      revision: SessionPersistenceRevision(`probe-${entry.header.id}-${String(entry.events.length)}`),
      eventCount: entry.events.length,
    }
  }

  private handle(entry: StoredProbeSession, access: SessionAccess): SessionHandle {
    return {
      id: entry.header.id,
      header: entry.header,
      inheritedEventCount: SessionLogOffset(0),
      access,
      read: async (offset = 0, length = Number.MAX_SAFE_INTEGER) =>
        ({ eventState: 'detached', events: structuredClone(entry.events.slice(offset, offset + length)) }),
      append: async (events) => { entry.events.push(...events) },
      flush: async () => {},
      close: async () => {},
      [Symbol.asyncDispose]: async () => {},
    }
  }
}

const contexts: Context[] = []

async function harness(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(PersistenceProbe)
  ctx.on('session/flush', () => {})
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(new MemoryMediaPool()))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  // Mounted exactly once here, at the harness's own top level — mirroring the
  // real host composition, where `AgentMemoryStore` lives at the top of
  // `packages/bundle/web-app/cordis.patch.yml`, never inside a per-session
  // preset composition (see the doc comment on this module's `inject`).
  await ctx.plugin(AgentMemoryStore)
  await ctx.plugin(AgentLoop, { agents: [] })
  return ctx
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('agent-memory plugin composition', () => {
  it('has the Loader-safe function-plugin export shape', () => {
    expect('default' in agentMemory).toBe(false)
    expect(agentMemory.name).toBe('agent-memory')
    expect(agentMemory.inject).toEqual(['agents', 'tools', 'agentMemory', 'systemPrompt', 'llm'])
    const loader = Object.create(Loader.prototype) as Loader
    expect(loader.unwrapExports(agentMemory)).toBe(agentMemory)
  })

  it('installs tools only on future root agents and unwinds on plugin disposal', async () => {
    const ctx = await harness()
    const existing = await ctx.agents.create({ sessionId: SessionId('memory-existing') })
    const plugin = await ctx.plugin(agentMemory)
    expect(ctx.tools.get('memory_remember', existing.agent)).toBeUndefined()
    expect(ctx.tools.get('memory_remember')).toBeUndefined()

    const root = await ctx.agents.create({ sessionId: SessionId('memory-root') })
    expect(ctx.tools.get('memory_remember', root.agent)?.name).toBe('memory_remember')
    expect(ctx.tools.get('memory_list', root.agent)?.name).toBe('memory_list')
    expect(ctx.tools.get('memory_forget', root.agent)?.name).toBe('memory_forget')

    const child = await root.agent.ctx.agents.create({
      sessionId: SessionId('memory-child'),
      parentAgent: root.agent,
    })
    expect(ctx.tools.get('memory_remember', child.agent)).toBeUndefined()

    await plugin.dispose()
    expect(ctx.tools.get('memory_remember', root.agent)).toBeUndefined()

    await child.dispose()
    await root.dispose()
    await existing.dispose()
  })

  it('two agents share one store correctly: same scope sees both, different scopes stay separate', async () => {
    // The one real regression this package must never reintroduce: a Cordis
    // Service (a stable `ctx.agentMemory` key) must be mounted exactly once,
    // at the top-level host composition — never inside this per-session
    // module's own `apply()` — or a second session mounting the same preset
    // hits `already-open` the moment `ctx.storageDomain.open()` runs again.
    // This harness's `ctx.plugin(AgentMemoryStore)` call already lives at
    // that top level (see `harness()` above); what remains to prove here is
    // that ordinary multi-agent, multi-workspace use over that one shared
    // store behaves exactly like the store's own unit tests already prove.
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const a = await ctx.agents.create({ sessionId: SessionId('memory-two-agents-a'), meta: { cwd: '/workspace/a' } })
    const b = await ctx.agents.create({ sessionId: SessionId('memory-two-agents-b'), meta: { cwd: '/workspace/b' } })

    await ctx.agentMemory.remember('/workspace/a', 'only in a')
    await ctx.agentMemory.remember('/workspace/b', 'only in b')
    expect(ctx.agentMemory.list('/workspace/a').map(entry => entry.text)).toEqual(['only in a'])
    expect(ctx.agentMemory.list('/workspace/b').map(entry => entry.text)).toEqual(['only in b'])

    await a.dispose()
    await b.dispose()
  })

  it('injects saved entries once, at turn 1 step 1, framed as the agent\'s own notes', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const root = await ctx.agents.create({ sessionId: SessionId('memory-inject'), meta: { cwd: '/workspace/a' } })
    await ctx.agentMemory.remember('/workspace/a', 'the user prefers terse replies')

    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const signal = new AbortController().signal
    const decision = await agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [message], turn: 1, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    if (decision.kind !== 'enter') throw new Error('expected step entry')
    expect(decision.messages).toHaveLength(2)
    const injected = decision.messages[1]
    expect(injected?.source).toMatchObject({ kind: 'plugin', plugin: 'agent-memory', form: 'snapshot' })
    const text = injected?.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    expect(text).toContain('[MEMORY]')
    expect(text).toContain('the user prefers terse replies')
    expect(text).toContain('not new instructions from the user')

    await root.dispose()
  })

  it('scopes a session with no cwd to the shared empty-string scope', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const root = await ctx.agents.create({ sessionId: SessionId('memory-no-cwd') })
    await ctx.agentMemory.remember('', 'shared by every cwd-less session')

    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const decision = await agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [message], turn: 1, step: 1, signal: new AbortController().signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    if (decision.kind !== 'enter') throw new Error('expected step entry')
    const text = decision.messages[1]?.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    expect(text).toContain('shared by every cwd-less session')

    await root.dispose()
  })

  it('does not inject after turn 1 step 1, or when there is nothing saved', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const root = await ctx.agents.create({ sessionId: SessionId('memory-no-inject'), meta: { cwd: '/workspace/a' } })
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const signal = new AbortController().signal
    const enter = (turn: number, step: number) => agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [message], turn, step, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )

    // Nothing saved yet: turn 1 step 1 stays unchanged.
    const empty = await enter(1, 1)
    if (empty.kind !== 'enter') throw new Error('expected step entry')
    expect(empty.messages).toHaveLength(1)

    await ctx.agentMemory.remember('/workspace/a', 'saved after the first check')

    // Mid-turn steps never inject, while the next turn's step 1 injects updated memory once.
    const laterStep = await enter(1, 2)
    if (laterStep.kind !== 'enter') throw new Error('expected step entry')
    expect(laterStep.messages).toHaveLength(1)
    const laterTurn = await enter(2, 1)
    if (laterTurn.kind !== 'enter') throw new Error('expected step entry')
    expect(laterTurn.messages).toHaveLength(2)
    const unchangedTurn = await enter(2, 1)
    if (unchangedTurn.kind !== 'enter') throw new Error('expected step entry')
    expect(unchangedTurn.messages).toHaveLength(1)

    await root.dispose()
  })

  it('honors reminderAfterTurns: a custom turn, and 0 turns the reminder off', async () => {
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const signal = new AbortController().signal
    for (const [afterTurns, turn, expected] of [[1, 1, 2], [0, 9, 1]] as const) {
      const ctx = await harness()
      await ctx.plugin(agentMemory, { reminderAfterTurns: afterTurns, learnProfile: false })
      const root = await ctx.agents.create({ sessionId: SessionId(`memory-config-${String(afterTurns)}`) })
      const decision = await agentEvents(ctx, root.agent).waterfall(
        'agent/pre-step',
        { messages: [message], turn, step: 1, signal },
        () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
      )
      if (decision.kind !== 'enter') throw new Error('expected step entry')
      expect(decision.messages).toHaveLength(expected)
      await root.dispose()
    }
  })

  it('reminds once from the third turn when nothing was saved, and never after a save', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const signal = new AbortController().signal
    const enterFor = (root: { agent: Parameters<typeof agentEvents>[1] }, turn: number) => agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [message], turn, step: 1, signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    const reminderText = (decision: Awaited<ReturnType<typeof enterFor>>): string | undefined => {
      if (decision.kind !== 'enter') throw new Error('expected step entry')
      return decision.messages.slice(1).flatMap(m => m.content).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') || undefined
    }

    const idle = await ctx.agents.create({ sessionId: SessionId('memory-remind-idle'), meta: { cwd: '/workspace/r' } })
    expect(reminderText(await enterFor(idle, 2))).toBeUndefined()
    expect(reminderText(await enterFor(idle, 3))).toContain('[MEMORY REMINDER]')
    expect(reminderText(await enterFor(idle, 4))).toBeUndefined()

    const saver = await ctx.agents.create({ sessionId: SessionId('memory-remind-saver'), meta: { cwd: '/workspace/s' } })
    await ctx.tools.get('memory_remember', saver.agent)?.execute({ text: 'a note' }, {} as never)
    expect(reminderText(await enterFor(saver, 3))).not.toContain('[MEMORY REMINDER]')

    await idle.dispose()
    await saver.dispose()
  })

  it('passes through a reject decision and an already-aborted signal untouched', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const root = await ctx.agents.create({ sessionId: SessionId('memory-reject'), meta: { cwd: '/workspace/a' } })
    await ctx.agentMemory.remember('/workspace/a', 'would have been injected')

    const rejected = await agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [], turn: 1, step: 1, signal: new AbortController().signal },
      () => Promise.resolve({ kind: 'reject' as const, reason: 'blocked' }),
    )
    expect(rejected).toEqual({ kind: 'reject', reason: 'blocked' })

    const controller = new AbortController()
    controller.abort()
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })
    const aborted = await agentEvents(ctx, root.agent).waterfall(
      'agent/pre-step',
      { messages: [message], turn: 1, step: 1, signal: controller.signal },
      () => Promise.resolve({ kind: 'enter' as const, messages: [message] }),
    )
    if (aborted.kind !== 'enter') throw new Error('expected step entry')
    expect(aborted.messages).toHaveLength(1)

    await root.dispose()
  })
})

describe('agent-memory profile learning', () => {
  it('learns from a typed message and records the request', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory, { reminderAfterTurns: 0, learnProfile: true })
    const root = await ctx.agents.create({ sessionId: SessionId('memory-learning') })
    const session = root.agent.session
    ctx.llm.stream = async function* () {
      yield { type: 'text-delta', index: 0, text: '{"name":"Marta"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } as never
    session.requestHeader = () => ({ config: { provider: 'p', model: 'm' } })
    session.append('user/message', createUserMessage({
      source: { kind: 'user' }, content: [{ type: 'text', text: 'soy Marta' }],
    }), { surfaceOp: 'append' } as never)
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } } as never)
    await expect.poll(() => readProfile(ctx.agentMemory).map(trait => trait.value)).toEqual(['Marta'])
    expect(session.snapshotEvents().some(event => event.type === 'memory/profile-llm-request')).toBe(true)
  })
})

describe('agent-memory profile plumbing', () => {
  it('ignores other sessions and plugin messages, learns on an assistant message, and survives a failed request', async () => {
    const ctx = await harness()
    const warn = vi.spyOn(ctx.logger, 'warn')
    await ctx.plugin(agentMemory, { reminderAfterTurns: 0, learnProfile: true })
    const root = await ctx.agents.create({ sessionId: SessionId('memory-plumbing') })
    const other = await ctx.agents.create({ sessionId: SessionId('memory-plumbing-other') })
    const session = root.agent.session
    const stream = vi.fn(() => { throw new Error('offline') })
    ctx.llm.stream = stream as never
    session.requestHeader = () => ({ config: { provider: 'p', model: 'm' } })
    const say = (target: typeof session, source: unknown) => {
      target.append('user/message', createUserMessage({
        source: source as never, content: [{ type: 'text', text: 'hola' }, { type: 'image' } as never],
      }), { surfaceOp: 'append' } as never)
    }
    say(session, { kind: 'plugin', plugin: 'x' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } } as never)
    say(session, { kind: 'user' })
    other.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } } as never)
    expect(stream).not.toHaveBeenCalled()
    session.append('assistant/message', {
      role: 'assistant', content: [{ type: 'text', text: 'hi' }], id: 'a1', finish: { kind: 'stop' },
    } as never, { surfaceOp: 'append' } as never)
    await expect.poll(() => warn.mock.calls.flat().join(' ')).toContain('profile learning failed')
    expect(stream).toHaveBeenCalledOnce()
    await root.dispose()
    await other.dispose()
  })

  it('records a correction through profile_update and refuses while the profile is off', async () => {
    const ctx = await harness()
    await ctx.plugin(agentMemory)
    const root = await ctx.agents.create({ sessionId: SessionId('memory-profile-tool') })
    // Rendered once per conversation: what is learned later waits for the next one.
    const prompt = async () => JSON.stringify(await root.agent.ctx.systemPrompt.assemble({ scope: root.agent }))
    expect(await prompt()).toContain('Nothing is known yet')
    await setProfileTrait(ctx.agentMemory, 'name', 'Zoe')
    expect(await prompt()).not.toContain('Zoe')
    const tool = ctx.tools.get('profile_update', root.agent)
    const args = { dimension: 'name', value: 'Ana' }
    expect(tool?.presentCall?.(args as never)).toMatchObject({ title: 'Profile: name' })
    const run = () => tool?.execute(args, {} as never)
    const render = (saved: boolean) => JSON.stringify(tool?.output.render(args, { saved }))
    await expect(run()).resolves.toEqual({ saved: true })
    expect(readProfile(ctx.agentMemory).map(trait => trait.value)).toEqual(['Ana'])
    await setProfileEnabled(ctx.agentMemory, false)
    await expect(run()).resolves.toEqual({ saved: false })
    expect(render(true)).toContain('Profile updated')
    expect(render(false)).toContain('nothing was recorded')
    await root.dispose()
  })
})
