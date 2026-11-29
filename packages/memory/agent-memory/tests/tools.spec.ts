import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent, AgentCancelCause, InboxTarget } from '@eddym06/traceagent-agent'
import { unsupportedInbox } from '@eddym06/traceagent-agent-loop-testkit'
import { ToolCallId } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import Storage from '@eddym06/traceagent-storage'
import { DomainFacility } from '@eddym06/traceagent-storage-domain'
import ToolRuntime from '@eddym06/traceagent-tools'
import type { ToolExecutionResult } from '@eddym06/traceagent-tools'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { AgentMemoryStore, MAX_ENTRIES_PER_SCOPE, MAX_ENTRY_TEXT_LENGTH } from '../src/store.ts'
import { registerAgentMemoryTools } from '../src/tools.ts'

const signal = new AbortController().signal
const contexts: Context[] = []

interface ToolHarness {
  readonly ctx: Context
  readonly agent: Agent
  readonly disposeTools: () => void
}

function stubAgent(ctx: Context, id: string, cwd?: string): Agent {
  const session = ctx.sessions.create(SessionId(id), cwd === undefined ? undefined : { meta: { cwd } })
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    inbox: unsupportedInbox(),
    status: 'idle',
    ctx: new Context(),
    send(_message: UserMessage, _target: InboxTarget, _wakeup: boolean) {},
    runMaintenance: task => task(signal),
    cancel(_cause: AgentCancelCause) {},
    whenIdle: () => Promise.resolve(),
    followup(_message: UserMessage) {},
    steer(_message: UserMessage) {},
    inject(_message: UserMessage) {},
  }
  return agent
}

/**
 * One isolated root context, its own `AgentMemoryStore`, and one stub agent
 * with tools registered on the shared root scope — a stub `agent.ctx` is a
 * bare unwired `Context()` with no `.tools` of its own (real agent contexts
 * are proper Cordis children; wiring that up is out of scope for this unit
 * test), so tests with a single agent per harness register there instead,
 * matching how `@eddym06/traceagent-schedule`'s own tests do the same thing.
 * Pass a shared `pool` to simulate two independent sessions (each its own
 * process-local store instance) reading and writing the same durable medium.
 */
async function harness(cwd?: string, pool = new MemoryMediaPool()): Promise<ToolHarness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend(pool))
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await ctx.plugin(AgentMemoryStore)
  const agent = stubAgent(ctx, `memory-tools-${Math.random()}`, cwd)
  ctx.agents.register(agent)
  const disposeTools = registerAgentMemoryTools(ctx, ctx, agent)
  return { ctx, agent, disposeTools }
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function execute(
  test: ToolHarness,
  name: string,
  args: unknown,
  agent: Agent = test.agent,
): Promise<ToolExecutionResult> {
  return test.ctx.agents.withInitiator(agent, () => test.ctx.tools.execute({
    signal,
    callId: ToolCallId(`call-${Math.random()}`),
    name,
    arguments: args,
    agent,
  }))
}

function value(result: ToolExecutionResult): unknown {
  expect(result.isError).toBe(false)
  if (result.isError) throw new Error('expected canonical value')
  const block = result.content[0]
  if (block?.type !== 'text') throw new Error('expected deterministic text content')
  expect(JSON.parse(block.text)).toEqual(result.value)
  return result.value
}

/**
 * A tool refusal with its stable code and a message the model reads.
 * @param code - the failure code the tool must report.
 * @returns the expected object, its message matched by type rather than by text.
 */
function failure(code: string): Record<string, unknown> {
  return { code, message: expect.any(String) }
}

describe('memory tools', () => {
  it('memory_list starts empty', async () => {
    const test = await harness('/workspace/a')
    expect(value(await execute(test, 'memory_list', {}))).toEqual([])
  })

  it('memory_remember creates, memory_list finds it, memory_forget removes it', async () => {
    const test = await harness('/workspace/a')
    const created = value(await execute(test, 'memory_remember', { text: 'user prefers terse replies' })) as {
      id: string
      text: string
    }
    expect(created.text).toBe('user prefers terse replies')
    expect(value(await execute(test, 'memory_list', {}))).toEqual([created])

    const deleted = value(await execute(test, 'memory_forget', { id: created.id }))
    expect(deleted).toEqual({ id: created.id, deleted: true })
    expect(value(await execute(test, 'memory_list', {}))).toEqual([])
  })

  it('global notes are shared across workspaces and found by id without naming the scope', async () => {
    const a = await harness('/workspace/a')
    const created = value(await execute(a, 'memory_remember', { text: 'user wants Spanish', scope: 'global' })) as {
      id: string
      scope: string
    }
    expect(created.scope).toBe('global')
    const local = value(await execute(a, 'memory_remember', { text: 'only here' })) as { scope: string }
    expect(local.scope).toBe('workspace')
    const listed = value(await execute(a, 'memory_list', {})) as Array<{ scope: string }>
    expect(listed.map(entry => entry.scope).sort()).toEqual(['global', 'workspace'])

    const updated = value(await execute(a, 'memory_remember', { text: 'user wants Spanish, informal', id: created.id })) as { scope: string }
    expect(updated.scope).toBe('global')
    expect(value(await execute(a, 'memory_forget', { id: created.id }))).toEqual({ id: created.id, deleted: true })
  })

  it('memory_remember with id overwrites in place', async () => {
    const test = await harness('/workspace/a')
    const created = value(await execute(test, 'memory_remember', { text: 'draft' })) as { id: string }
    const updated = value(await execute(test, 'memory_remember', { text: 'final', id: created.id })) as { id: string; text: string }
    expect(updated.id).toBe(created.id)
    expect(updated.text).toBe('final')
    expect(value(await execute(test, 'memory_list', {}))).toEqual([updated])
  })

  it('memory_remember with an unknown id returns not_found', async () => {
    const test = await harness('/workspace/a')
    expect(value(await execute(test, 'memory_remember', { text: 'x', id: 'nope' })))
      .toEqual(failure('not_found'))
  })

  it('memory_remember rejects empty text', async () => {
    const test = await harness('/workspace/a')
    expect(value(await execute(test, 'memory_remember', { text: '   ' })))
      .toEqual(failure('invalid_text'))
  })

  it('memory_remember rejects text over the length ceiling', async () => {
    const test = await harness('/workspace/a')
    expect(value(await execute(test, 'memory_remember', { text: 'x'.repeat(MAX_ENTRY_TEXT_LENGTH + 1) })))
      .toEqual(failure('invalid_text'))
  })

  it('memory_remember reports capacity_exceeded once a workspace is full', async () => {
    const test = await harness('/workspace/a')
    for (let index = 0; index < MAX_ENTRIES_PER_SCOPE; index += 1) {
      value(await execute(test, 'memory_remember', { text: `entry ${String(index)}` }))
    }
    expect(value(await execute(test, 'memory_remember', { text: 'one more' })))
      .toEqual(failure('capacity_exceeded'))
  })

  it('memory_forget on an unknown id reports deleted: false without error', async () => {
    const test = await harness('/workspace/a')
    expect(value(await execute(test, 'memory_forget', { id: 'does-not-exist' })))
      .toEqual({ id: 'does-not-exist', deleted: false })
  })

  it('two independent sessions sharing one durable medium never see each other\'s workspace', async () => {
    const pool = new MemoryMediaPool()
    const testA = await harness('/workspace/a', pool)
    const testB = await harness('/workspace/b', pool)

    value(await execute(testA, 'memory_remember', { text: 'only in a' }))
    value(await execute(testB, 'memory_remember', { text: 'only in b' }))

    expect((value(await execute(testA, 'memory_list', {})) as { text: string }[]).map(e => e.text))
      .toEqual(['only in a'])
    expect((value(await execute(testB, 'memory_list', {})) as { text: string }[]).map(e => e.text))
      .toEqual(['only in b'])
  })

  it('a session with no cwd shares the empty-string scope', async () => {
    const test = await harness(undefined)
    value(await execute(test, 'memory_remember', { text: 'no workspace here' }))
    expect((value(await execute(test, 'memory_list', {})) as { text: string }[]).map(e => e.text))
      .toEqual(['no workspace here'])
  })

  it('disposing the registration removes all three tools', async () => {
    const test = await harness('/workspace/a')
    test.disposeTools()
    const result = await execute(test, 'memory_list', {})
    expect(result.isError).toBe(true)
    expect(result.error?.info).toMatchObject({ code: 'UNKNOWN_TOOL' })
  })

  it('registers three generic-card tools with the expected pending presentation', async () => {
    const test = await harness('/workspace/a')
    expect(['memory_remember', 'memory_list', 'memory_forget'].map(name => test.ctx.tools.get(name)?.name))
      .toEqual(['memory_remember', 'memory_list', 'memory_forget'])
    expect(test.ctx.tools.get('memory_remember')?.presentCall?.({ text: 'x'.repeat(80) }))
      .toEqual({ card: 'generic', title: `Remember: ${'x'.repeat(60)}`, kind: 'other', rawInput: { text: 'x'.repeat(80) } })
    expect(test.ctx.tools.get('memory_list')?.presentCall?.({}))
      .toEqual({ card: 'generic', title: 'List memory', kind: 'read' })
    expect(test.ctx.tools.get('memory_forget')?.presentCall?.({ id: 'entry-1' }))
      .toEqual({ card: 'generic', title: 'Forget memory entry entry-1', kind: 'other', rawInput: { id: 'entry-1' } })
  })

  it('rolls back earlier tool registrations when a later name conflicts', async () => {
    const test = await harness('/workspace/a')
    const list = test.ctx.tools.get('memory_list')
    if (list === undefined) throw new Error('expected registered list tool')
    test.disposeTools()
    const disposeConflict = test.ctx.tools.register(list)

    expect(() => registerAgentMemoryTools(test.ctx, test.ctx, test.agent)).toThrow()
    expect(test.ctx.tools.get('memory_remember')).toBeUndefined()
    expect(test.ctx.tools.get('memory_list')).toBe(list)
    expect(test.ctx.tools.get('memory_forget')).toBeUndefined()
    disposeConflict()
  })

  it('memory_remember maps an unexpected store failure to internal_error', async () => {
    const test = await harness('/workspace/a')
    const spy = vi.spyOn(AgentMemoryStore.prototype, 'remember').mockRejectedValueOnce(new Error('disk unavailable'))
    expect(value(await execute(test, 'memory_remember', { text: 'x' })))
      .toEqual(failure('internal_error'))
    spy.mockRestore()
  })
})
