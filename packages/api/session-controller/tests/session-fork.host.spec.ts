/** Session Controller fork boundaries, lineage, and inherited model routing. */

import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import AgentRegistry, { agentEvents } from '@eddym06/traceagent-agent'
import type { Agent, AgentHandle, CreateAgentOptions } from '@eddym06/traceagent-agent'
import { createUserMessage, ReasoningEffortId, ToolCallId } from '@eddym06/traceagent-llm'
import type { LlmCallConfig } from '@eddym06/traceagent-llm'
import SessionStore, { SESSION_FORMAT_VERSION, SessionLogOffset, SessionSeq } from '@eddym06/traceagent-session'
import type { Session, SessionEvent, SessionHeader, SessionId } from '@eddym06/traceagent-session'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import type { Workspace } from '@eddym06/traceagent-workspace'
import { createBranchViewRegistry } from '@eddym06/traceagent-workspace-branch-view'
import { createCheckpointStore } from '@eddym06/traceagent-workspace-checkpoint-store'
import {
  createSessionTestRemote, installSessionReadTestServices, testSessionPersistence,
} from './test-remote.ts'

const sid = (id: string): SessionId => id as SessionId

function request<P>(payload: P): P {
  return payload
}

async function composed(workspaces: readonly Workspace[] = []): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(AgentRegistry)
  installSessionReadTestServices(ctx)
  ctx.provide('workspaceRegistry', { list: () => workspaces } as never)
  ctx.agents.setFactory({
    createAgent: async (ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle> => {
      const session = ctx.sessions.create(options.sessionId, {
        ...options.seed === undefined ? {} : { seed: [...options.seed] },
        ...options.meta === undefined ? {} : { meta: options.meta },
        ...options.inheritedEventCount === undefined
          ? {}
          : { inheritedEventCount: options.inheritedEventCount },
      })
      const agent = {} as Agent
      const agentCtx = ownerCtx
      Object.assign(agent, { id: session.id, session, status: 'idle', ctx: agentCtx })
      await options.setup?.(agentCtx, agent)
      ctx.agents.register(agent)
      return { agent, dispose: () => Promise.resolve() }
    },
    resume: () => Promise.reject(new Error('fork test sources are live')),
  })
  return ctx
}

/** Tail turn appended after the completed ones: left open, or closed as aborted (a stopped turn). */
type Tail = 'none' | 'open' | 'aborted'

function liveAgent(
  ctx: Context,
  id: string,
  turns: number,
  tail: Tail = 'none',
  lineage: { parentSession?: SessionId; origin?: 'subagent' } = {},
): Session {
  const session = ctx.sessions.create(sid(id), { meta: { cwd: '/proj', ...lineage } })
  for (let turn = 1; turn <= turns; turn++) {
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `prompt ${String(turn)}` }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  if (tail !== 'none') {
    session.append('turn/start', { turn: turns + 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'open prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    if (tail === 'aborted') session.append('turn/end', {
      turn: turns + 1,
      reason: { kind: 'aborted', reason: { kind: 'user' } },
    })
  }
  ctx.agents.register({ id: session.id, session, status: 'idle', ctx } as Agent)
  return session
}

const remote = (ctx: Context) => createSessionTestRemote(ctx, {
  defaultModelSelection: () => ({ provider: 'default-provider', model: 'default-model' }),
  cwd: '/tmp',
})

describe('sessions.fork', () => {
  it('replays a completed text-only conversation without a workspace checkpoint', async () => {
    const ctx = await composed()
    try {
      const source = ctx.sessions.create(sid('text-only-rewind'))
      source.append('turn/start', { turn: 1, rewindable: false, nonRewindableReasons: ['workspace-not-configured'] })
      source.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'old' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
      source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
      const result = await remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 })
      expect(result.ok).toBe(true)
      if (result.ok) expect(ctx.sessions.get(result.value.sessionId)?.snapshotEvents().map(event => event.type)).toEqual(['session/end-seed'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('does not bypass the checkpoint for a workspace-less turn that ran a tool', async () => {
    const ctx = await composed()
    try {
      const source = ctx.sessions.create(sid('tool-rewind'))
      source.append('turn/start', { turn: 1, rewindable: false, nonRewindableReasons: ['workspace-not-configured'] })
      source.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('call'), name: 'bash', arguments: '{}' })
      source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
      await expect(remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 }))
        .resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('materializes an actual child workspace at the pre-turn state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-resubmit-fork-'))
    const ctx = await composed()
    try {
      const logicalRoot = join(root, 'logical')
      await mkdir(logicalRoot)
      await writeFile(join(logicalRoot, 'file.txt'), 'before')
      const store = await createCheckpointStore({ storePath: join(root, 'checkpoints') })
      const views = createBranchViewRegistry({ viewsRoot: join(root, 'views'), store })
      ctx.provide('workspaceBranchViews', views)
      const source = ctx.sessions.create(sid('real-rewind-source'), { meta: { cwd: logicalRoot } })
      const sourceView = await views.create({ branchId: source.id, sessionId: source.id, logicalRoot })
      const baseline = await store.capture({ roots: [sourceView.physicalRoot], branchId: source.id, sessionId: source.id })
      source.append('turn/start', { turn: 1, checkpointManifestId: baseline.id, rewindable: true })
      source.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'old' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
      source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
      await writeFile(join(sourceView.physicalRoot, 'file.txt'), 'after')

      const result = await remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 })

      expect(result.ok, result.ok ? undefined : result.error.message).toBe(true)
      if (result.ok) {
        const childView = await views.get(result.value.sessionId)
        expect(await readFile(join(childView!.physicalRoot, 'file.txt'), 'utf8')).toBe('before')
        expect(await readFile(join(sourceView.physicalRoot, 'file.txt'), 'utf8')).toBe('after')
        expect(await readFile(join(logicalRoot, 'file.txt'), 'utf8')).toBe('before')
      }
      await mkdir(join(sourceView.physicalRoot, 'node_modules'))
      await expect(remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 }))
        .resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
  it('rewinds the first user turn before publishing a child and keeps its source intact', async () => {
    const ctx = await composed()
    const source = ctx.sessions.create(sid('first-rewind-source'), { meta: { cwd: '/proj' } })
    source.append('turn/start', { turn: 1, checkpointManifestId: 'manifest-first', rewindable: true })
    source.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'old' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
    const original = source.snapshotEvents()
    const create = vi.fn().mockResolvedValue({ branchId: 'child', sessionId: 'child', logicalRoot: '/proj', physicalRoot: '/views/child' })
    const drop = vi.fn().mockResolvedValue(undefined)
    ctx.provide('workspaceBranchViews', { create, drop, get: vi.fn() })

    const result = await remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(create).toHaveBeenCalledWith({
        branchId: result.value.sessionId, sessionId: result.value.sessionId,
        logicalRoot: '/proj', manifestId: 'manifest-first',
      })
      expect(ctx.sessions.get(result.value.sessionId)?.snapshotEvents().map(event => event.type))
        .toEqual(['session/end-seed'])
    }
    expect(source.snapshotEvents()).toEqual(original)
    expect(drop).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('rejects a turn invalidated after its checkpoint was captured', async () => {
    const ctx = await composed()
    const source = ctx.sessions.create(sid('invalidated-rewind-source'), { meta: { cwd: '/proj' } })
    source.append('turn/start', { turn: 1, checkpointManifestId: 'manifest-first', rewindable: true })
    source.append('turn/end', { turn: 1, reason: { kind: 'completed' }, nonRewindableReasons: ['node-modules-excluded'] })
    ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
    const create = vi.fn()
    ctx.provide('workspaceBranchViews', { create, get: vi.fn(), drop: vi.fn() })
    await expect(remote(ctx).fork({ sessionId: source.id, rewindTurn: 1 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
    expect(create).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('rewinds an intermediate turn from its prior end and rejects missing baselines', async () => {
    const ctx = await composed()
    const source = ctx.sessions.create(sid('middle-rewind-source'), { meta: { cwd: '/proj' } })
    for (let turn = 1; turn <= 3; turn++) {
      source.append('turn/start', { turn, checkpointManifestId: `manifest-${turn}`, rewindable: true })
      source.append('user/message', createUserMessage({ content: [{ type: 'text', text: `old-${turn}` }], source: { kind: 'user' } }), { surfaceOp: 'append' })
      source.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
    ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
    const create = vi.fn().mockResolvedValue({})
    ctx.provide('workspaceBranchViews', { create, drop: vi.fn(), get: vi.fn() })

    const result = await remote(ctx).fork({ sessionId: source.id, rewindTurn: 2 })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ manifestId: 'manifest-2' }))
      expect(ctx.sessions.get(result.value.sessionId)?.snapshotEvents().map(event => event.type)).toEqual([
        'turn/start', 'user/message', 'turn/end', 'session/end-seed',
      ])
    }
    await expect(remote(ctx).fork({ sessionId: source.id, rewindTurn: 4 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
    await ctx.fiber.dispose()
  })

  it('rejects malformed rewinds and a turn without a completed predecessor', async () => {
    const ctx = await composed()
    const source = ctx.sessions.create(sid('invalid-rewind-source'), { meta: { cwd: '/proj' } })
    source.append('turn/start', { turn: 2, checkpointManifestId: 'manifest-2', rewindable: true })
    source.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
    const proxy = remote(ctx)
    for (const rewindTurn of [0, 1.5]) {
      await expect(proxy.fork({ sessionId: source.id, rewindTurn }))
        .resolves.toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
    }
    await expect(proxy.fork({ sessionId: source.id, rewindTurn: 2, atSeq: 0 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
    await expect(proxy.fork({ sessionId: source.id, rewindTurn: 2 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'session/fork-unavailable' } })
    await ctx.fiber.dispose()
  })

  it('rejects an unavailable workspace view and drops an unpublished child view after agent creation fails', async () => {
    const ctx = await composed()
    const source = ctx.sessions.create(sid('failed-rewind-source'), { meta: { cwd: '/proj' } })
    source.append('turn/start', { turn: 1, checkpointManifestId: 'manifest-1', rewindable: true })
    source.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    ctx.agents.register({ id: source.id, session: source, status: 'idle', ctx } as Agent)
    const proxy = remote(ctx)
    await expect(proxy.fork({ sessionId: source.id, rewindTurn: 1 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'gateway/internal' } })
    const create = vi.fn().mockResolvedValue({})
    const drop = vi.fn().mockResolvedValue(undefined)
    ctx.provide('workspaceBranchViews', { create, drop, get: vi.fn() })
    vi.spyOn(ctx.agents, 'create').mockRejectedValueOnce(new Error('agent unavailable'))
    await expect(proxy.fork({ sessionId: source.id, rewindTurn: 1 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'gateway/internal' } })
    expect(create).toHaveBeenCalledOnce()
    expect(drop).toHaveBeenCalledWith(expect.any(String))
    await ctx.fiber.dispose()
  })
  it('cuts at the anchored completed turn and records lineage and cwd', async () => {
    const ctx = await composed()
    const source = liveAgent(ctx, 'session-source', 2)
    const response = await remote(ctx).fork(request({ sessionId: source.id, atSeq: 1 }))
    expect(response.ok ? null : response.error).toBeNull()
    if (!response.ok) return
    const child = ctx.sessions.get(response.value.sessionId)
    expect(child?.snapshotEvents().map(event => event.type)).toEqual([
      'turn/start', 'user/message', 'turn/end', 'session/end-seed',
    ])
    expect(child?.header.parentSession).toBe(source.id)
    expect(child?.header.cwd).toBe('/proj')
    await ctx.fiber.dispose()
  })

  it('attaches a subagent fork to its nearest workspace-owning ancestor', async () => {
    const accounted: SessionId[] = []
    const attachSession = vi.fn<(sessionId: SessionId) => Promise<void>>()
      .mockResolvedValue(undefined)
    const workspace = {
      sessionIds: accounted,
      attachSession,
    } as unknown as Workspace
    const ctx = await composed([workspace])
    const owner = liveAgent(ctx, 'session-owner', 1)
    accounted.push(owner.id)
    const child = liveAgent(ctx, 'session-child', 1, 'none', {
      parentSession: owner.id,
      origin: 'subagent',
    })
    const grandchild = liveAgent(ctx, 'session-grandchild', 1, 'none', {
      parentSession: child.id,
      origin: 'subagent',
    })
    vi.spyOn(ctx.sessionQuery, 'traceSession').mockResolvedValue({
      target: { header: grandchild.header, live: true, persisted: false },
      ancestors: [
        { header: child.header, live: true, persisted: false },
        { header: owner.header, live: true, persisted: false },
      ],
      descendants: [],
      complete: true,
      root: { header: owner.header, live: true, persisted: false },
    })

    const response = await remote(ctx).fork(request({ sessionId: grandchild.id }))

    expect(response.ok).toBe(true)
    if (!response.ok) return
    expect(attachSession).toHaveBeenCalledWith(response.value.sessionId)
    expect(ctx.sessions.get(response.value.sessionId)?.header).toMatchObject({
      parentSession: grandchild.id,
      cwd: '/proj',
    })
    expect(ctx.sessions.get(response.value.sessionId)?.header.origin).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('forks a persisted subagent without resuming its Agent', async () => {
    const ctx = await composed()
    const sourceId = sid('session-cold-subagent')
    const parentId = sid('session-cold-parent')
    const header: SessionHeader = {
      version: SESSION_FORMAT_VERSION,
      id: sourceId,
      createdAt: 1,
      cwd: '/proj',
      parentSession: parentId,
      isSeeded: false,
      origin: 'subagent',
    }
    const events = [
      {
        type: 'turn/start',
        seq: SessionSeq(0),
        time: 1,
        data: {
          turn: 1,
          trigger: { kind: 'message', source: { kind: 'user' } },
        } as SessionEvent<'turn/start'>['data'],
      },
      {
        type: 'user/message',
        seq: SessionSeq(1),
        time: 2,
        data: createUserMessage({ content: [{ type: 'text', text: 'work' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
      { type: 'turn/end', seq: SessionSeq(2), time: 3, data: { turn: 1, reason: { kind: 'completed' } } },
    ] satisfies SessionEvent[]
    ctx.provide('sessionPersistence', testSessionPersistence(ctx, {
      list: () => Promise.resolve([header]),
      inspect: () => Promise.resolve({
        meta: header,
        inheritedEventCount: SessionLogOffset(0),
        events,
      }),
    }) as never)
    const resume = vi.spyOn(ctx.agents, 'resume')

    const response = await remote(ctx).fork(request({ sessionId: sourceId }))

    expect(response.ok).toBe(true)
    if (!response.ok) return
    expect(resume).not.toHaveBeenCalled()
    expect(ctx.agents.get(sourceId)).toBeUndefined()
    expect(ctx.sessions.get(response.value.sessionId)?.header).toMatchObject({
      parentSession: sourceId,
      cwd: '/proj',
    })
    expect(ctx.sessions.get(response.value.sessionId)?.header.origin).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('uses the last completed turn only for omitted and past-end anchors', async () => {
    const ctx = await composed()
    const source = liveAgent(ctx, 'session-tail', 2, 'open')
    const proxy = remote(ctx)
    const expectedTypes = [
      'turn/start', 'user/message', 'turn/end',
      'turn/start', 'user/message', 'turn/end',
      'session/end-seed',
    ]
    const omitted = await proxy.fork(request({ sessionId: source.id }))
    expect(omitted.ok).toBe(true)
    if (omitted.ok) {
      expect(ctx.sessions.get(omitted.value.sessionId)?.snapshotEvents().map(event => event.type))
        .toEqual(expectedTypes)
    }
    const pastEnd = await proxy.fork(request({ sessionId: source.id, atSeq: 999 }))
    expect(pastEnd.ok).toBe(true)
    if (pastEnd.ok) {
      expect(ctx.sessions.get(pastEnd.value.sessionId)?.snapshotEvents().map(event => event.type))
        .toEqual(expectedTypes)
    }
    await ctx.fiber.dispose()
  })

  it('rejects invalid fork anchors before reading or creating a Session', async () => {
    const ctx = await composed()
    const proxy = remote(ctx)

    for (const atSeq of [-1, 0.5]) {
      await expect(proxy.fork(request({ sessionId: sid('missing'), atSeq })))
        .resolves.toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
    }
    expect(ctx.sessions.list()).toEqual([])
    await ctx.fiber.dispose()
  })

  it('cuts through an aborted turn: stopped is closed, not open', async () => {
    const ctx = await composed()
    const source = liveAgent(ctx, 'session-aborted', 1, 'aborted')
    // What a stopped message's fork button anchors on: the frozen node sits
    // one event before its turn/end, floored client-side to that event's seq.
    const anchor = (source.snapshotEvents().at(-1)?.seq ?? 0) - 1
    const response = await remote(ctx).fork(request({ sessionId: source.id, atSeq: anchor }))
    expect(response.ok).toBe(true)
    if (!response.ok) return
    expect(ctx.sessions.get(response.value.sessionId)?.snapshotEvents().map(event => event.type)).toEqual([
      'turn/start', 'user/message', 'turn/end',
      'turn/start', 'user/message', 'turn/end',
      'session/end-seed',
    ])
    await ctx.fiber.dispose()
  })

  it('rejects an in-log anchor whose turn is still open', async () => {
    const ctx = await composed()
    const source = liveAgent(ctx, 'session-open', 1, 'open')
    const anchor = source.snapshotEvents().at(-1)?.seq ?? 0
    const response = await remote(ctx).fork(request({ sessionId: source.id, atSeq: anchor }))
    expect(response).toMatchObject({
      ok: false,
      error: { code: 'session/fork-unavailable', details: { sessionId: source.id } },
    })
    if (!response.ok) expect(response.error.message).toMatch(/has not completed/)
    await ctx.fiber.dispose()
  })

  it('installs the latest logged model selection before the child can run', async () => {
    const ctx = await composed()
    const source = liveAgent(ctx, 'session-routed', 1)
    source.append('request/header', {
      header: {
        config: {
          provider: 'inherited-provider',
          model: 'inherited-model',
          reasoningEffort: ReasoningEffortId('high'),
        },
      },
      reason: 'initial',
    })
    const response = await remote(ctx).fork(request({ sessionId: source.id }))
    expect(response.ok).toBe(true)
    if (!response.ok) return
    const child = ctx.agents.get(response.value.sessionId)
    if (child === undefined) throw new Error('fork did not publish the child agent')
    const assembly = await child.ctx.systemPrompt.assemble()
    expect(assembly.variables).toMatchObject({
      provider: 'inherited-provider',
      model: 'inherited-model',
    })
    const fallback: LlmCallConfig = { provider: 'default-provider', model: 'default-model' }
    await expect(agentEvents(child.ctx, child).waterfall(
      'agent/request', { turn: 1, step: 0, signal: new AbortController().signal }, () => Promise.resolve(fallback),
    )).resolves.toMatchObject({
      provider: 'inherited-provider',
      model: 'inherited-model',
      reasoningEffort: 'high',
    })
    await ctx.fiber.dispose()
  })
})
