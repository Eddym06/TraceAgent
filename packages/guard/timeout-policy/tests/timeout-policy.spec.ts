/**
 * Unit + real-load-path coverage for @eddym06/traceagent-tool-call-timeout-policy. The
 * timeout-wins cases drive the deadline under fake timers (deterministic — no
 * wall-clock race) and use a COOPERATIVE tool that settles only when its
 * `exec.signal` aborts, mirroring how a real capability forwards the signal and
 * reaches quiescence.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import Loader from '@eddym06/cordis-plugin-loader'
import { ToolCallId, HarnessError, createUserMessage, type StreamChunk } from '@eddym06/traceagent-llm'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import { SessionId, type Session, type SessionEvent } from '@eddym06/traceagent-session'
import { SettingsProvider } from '@eddym06/traceagent-settings'
import z from '@eddym06/schemastery'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture, TOOL_ABORTED, type ToolExecutionInput, type PostToolDecision } from '@eddym06/traceagent-tools'
import * as timeoutPolicy from '@eddym06/traceagent-tool-call-timeout-policy'
import { TOOL_TIMEOUT } from '@eddym06/traceagent-tool-call-timeout-policy'

const testToolSignal = new AbortController().signal

/** Mount the registry + the zero-config timeout-policy enforcer. */
async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(timeoutPolicy)
  return ctx
}

/** A cooperative tool that settles ONLY when its exec.signal aborts (returns text). */
const cooperativeTool = defineContentToolFixture({
  name: 'slow', description: 'stops when aborted', parameters: {}, timeoutMs: 100,
  execute(_args, exec): Promise<{ type: 'text'; text: string }[]> {
    const done = [{ type: 'text' as const, text: 'stopped cooperatively' }]
    if (exec.signal.aborted) return Promise.resolve(done)
    return new Promise((resolve) => { exec.signal.addEventListener('abort', () => { resolve(done) }) })
  },
})

/** A cooperative tool that THROWS its own upstream-abort error when aborted (web-provider shape). */
const abortThrowingTool = defineContentToolFixture({
  name: 'aborter', description: 'throws WEB_ABORTED when aborted', parameters: {}, timeoutMs: 100,
  execute(_args, exec): Promise<never> {
    if (exec.signal.aborted) return Promise.reject(new HarnessError('web fetch aborted', 'WEB_ABORTED'))
    return new Promise((_resolve, reject) => { exec.signal.addEventListener('abort', () => { reject(new HarnessError('web fetch aborted', 'WEB_ABORTED')) }) })
  },
})

describe('timeout-policy delegation (unconfigured / fast)', () => {
  it('delegates a tool with NO declared budget unchanged and does not touch exec.signal', async () => {
    const ctx = await setup()
    let seenSignal: AbortSignal | undefined
    ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'd', parameters: {},
      async execute(_a, exec) { seenSignal = exec.signal; return [{ type: 'text' as const, text: 'ok' }] } }))
    const upstream = new AbortController().signal
    const result = await ctx.tools.execute({ callId: ToolCallId('c1'), name: 'probe', arguments: {}, signal: upstream })
    expect(result.isError).toBe(false)
    expect(seenSignal).toBe(upstream)
  })

  it('a tool with a budget that returns fast keeps its own result (no timeout)', async () => {
    const ctx = await setup()
    ctx.tools.register(defineContentToolFixture({ name: 'fast', description: 'd', parameters: {}, timeoutMs: 10_000,
      async execute() { return [{ type: 'text' as const, text: 'ok' }] } }))
    const result = await ctx.tools.execute({ signal: testToolSignal, callId: ToolCallId('c1'), name: 'fast', arguments: {} })
    expect(result).toEqual({
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      value: [{ type: 'text', text: 'ok' }],
    })
  })

  it('a budgeted tool receives the DERIVED deadline signal (not the caller signal) during dispatch', async () => {
    const ctx = await setup()
    let seenSignal: AbortSignal | undefined
    ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'd', parameters: {}, timeoutMs: 10_000,
      async execute(_a, exec) { seenSignal = exec.signal; return [{ type: 'text' as const, text: 'ok' }] } }))
    const upstream = new AbortController().signal
    await ctx.tools.execute({ callId: ToolCallId('c1'), name: 'probe', arguments: {}, signal: upstream })
    expect(seenSignal).toBeDefined()
    expect(seenSignal).not.toBe(upstream)
  })
})

describe('timeout-policy signal restoration', () => {
  it('restores the caller signal for post-execute after wrapping', async () => {
    const ctx = await setup()
    ctx.tools.register(defineContentToolFixture({ name: 'fast', description: 'd', parameters: {}, timeoutMs: 10_000,
      async execute() { return [{ type: 'text' as const, text: 'ok' }] } }))
    let postSignal: AbortSignal | undefined | 'unset' = 'unset'
    ctx.on('tools/post-execute', async (exec, _result, next): Promise<PostToolDecision> => { postSignal = exec.signal; return next() })
    const upstream = new AbortController().signal
    await ctx.tools.execute({ callId: ToolCallId('c1'), name: 'fast', arguments: {}, signal: upstream })
    expect(postSignal).toBe(upstream)
  })
})

describe('timeout-policy TOOL_TIMEOUT replacement (deadline wins)', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('replaces a cooperative tool result with TOOL_TIMEOUT when its own deadline fires', async () => {
    const ctx = await setup()
    ctx.tools.register(cooperativeTool)
    const pending = ctx.tools.execute({ signal: testToolSignal, callId: ToolCallId('c1'), name: 'slow', arguments: {} })
    await vi.advanceTimersByTimeAsync(150)
    const result = await pending
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Error: tool call timed out after 100ms' }],
      isError: true,
      error: {
        message: 'tool call timed out after 100ms',
        info: { name: 'ToolTimeoutError', code: 'TOOL_TIMEOUT' },
      },
    })
  })

  it('replaces a provider-owned abort ERROR result with TOOL_TIMEOUT when the signal was ours', async () => {
    const ctx = await setup()
    ctx.tools.register(abortThrowingTool)
    const pending = ctx.tools.execute({ signal: testToolSignal, callId: ToolCallId('c1'), name: 'aborter', arguments: {} })
    await vi.advanceTimersByTimeAsync(150)
    const result = await pending
    expect(result.isError).toBe(true)
    expect(result.error).toEqual({
      message: 'tool call timed out after 100ms',
      info: { name: 'ToolTimeoutError', code: 'TOOL_TIMEOUT' },
    })
    expect(result.content[0]).toMatchObject({ text: 'Error: tool call timed out after 100ms' })
  })

  it('preserves registry ABORTED when the caller aborts first (upstream cancel, not our timeout)', async () => {
    const ctx = await setup()
    const entered = Promise.withResolvers<undefined>()
    ctx.tools.register(defineContentToolFixture({
      name: 'slow', description: 'stops when aborted', parameters: {}, timeoutMs: 100,
      execute(_args, exec) {
        entered.resolve(undefined)
        const done = [{ type: 'text' as const, text: 'stopped cooperatively' }]
        if (exec.signal.aborted) return Promise.resolve(done)
        return new Promise((resolve) => {
          exec.signal.addEventListener('abort', () => { resolve(done) }, { once: true })
        })
      },
    }))
    const upstream = new AbortController()
    const pending = ctx.tools.execute({ callId: ToolCallId('c1'), name: 'slow', arguments: {}, signal: upstream.signal })
    await entered.promise
    upstream.abort('user cancelled')
    await vi.advanceTimersByTimeAsync(0)
    const result = await pending
    expect(result.isError).toBe(true)
    expect(result.error).toEqual({
      message: 'tool call aborted',
      info: { name: 'AbortError', code: TOOL_ABORTED },
    })
    expect(result.content[0]).toMatchObject({ text: 'Error: tool call aborted' })
  })

  it('preserves TOOL_TIMEOUT when the deadline wins before a later caller abort', async () => {
    const ctx = await setup()
    const sawAbort = Promise.withResolvers<undefined>()
    const releaseCleanup = Promise.withResolvers<undefined>()
    ctx.tools.register(defineContentToolFixture({
      name: 'slow-cleanup', description: 'settles after abort cleanup', parameters: {}, timeoutMs: 100,
      async execute(_args, exec) {
        if (!exec.signal.aborted) {
          await new Promise<undefined>((resolve) => {
            exec.signal.addEventListener('abort', () => { resolve(undefined) }, { once: true })
          })
        }
        sawAbort.resolve(undefined)
        await releaseCleanup.promise
        return [{ type: 'text' as const, text: 'cleanup complete' }]
      },
    }))
    const upstream = new AbortController()
    const pending = ctx.tools.execute({
      callId: ToolCallId('timeout-first'), name: 'slow-cleanup', arguments: {}, signal: upstream.signal,
    })

    await vi.advanceTimersByTimeAsync(100)
    await sawAbort.promise
    upstream.abort('too late to replace timeout')
    releaseCleanup.resolve(undefined)

    await expect(pending).resolves.toMatchObject({
      isError: true,
      error: {
        message: 'tool call timed out after 100ms',
        info: { name: 'ToolTimeoutError', code: 'TOOL_TIMEOUT' },
      },
    })
  })
})

describe('timeout-policy contract', () => {
  it('exposes the owned code constant', () => {
    expect(TOOL_TIMEOUT).toBe('TOOL_TIMEOUT')
  })
})

describe('timeout-policy disposal (HMR safety)', () => {
  it('removes its tools/execute listener when the plugin fiber disposes', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    let seenSignal: AbortSignal | undefined
    ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'd', parameters: {}, timeoutMs: 10_000,
      async execute(_a, exec) { seenSignal = exec.signal; return [{ type: 'text' as const, text: 'ok' }] } }))
    const fiber = await ctx.plugin(timeoutPolicy)
    const upstream = new AbortController().signal
    await ctx.tools.execute({ callId: ToolCallId('c1'), name: 'probe', arguments: {}, signal: upstream })
    expect(seenSignal).not.toBe(upstream)
    await fiber.dispose()
    await ctx.tools.execute({ callId: ToolCallId('c2'), name: 'probe', arguments: {}, signal: upstream })
    expect(seenSignal).toBe(upstream)
  })
})

describe('ta-tool-call-timeout-policy real-load-path guard', () => {
  it('has no default export and keeps name/inject through unwrapExports', () => {
    expect('default' in timeoutPolicy).toBe(false)
    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(timeoutPolicy) as Record<string, unknown>
    expect(unwrapped).toBe(timeoutPolicy)
    expect(unwrapped.name).toBe('timeout-policy')
    expect(unwrapped.inject).toEqual(['tools'])
    expect(typeof unwrapped.apply).toBe('function')
  })

  it('boots over ctx.tools through the unwrapped module and wraps a budgeted tool', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.tools.register(defineContentToolFixture({ name: 'fast', description: 'd', parameters: {}, timeoutMs: 5_000,
      async execute() { return [{ type: 'text' as const, text: 'ok' }] } }))
    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(timeoutPolicy) as Parameters<Context['plugin']>[0]
    const fiber = await ctx.plugin(unwrapped)
    const result = await ctx.tools.execute({ signal: testToolSignal, callId: ToolCallId('c1'), name: 'fast', arguments: {} } satisfies ToolExecutionInput)
    expect(result.isError).toBe(false)
    await fiber.dispose()
  })
})

class MemorySettings extends SettingsProvider {
  readonly writable = false
  protected load(): Promise<Record<string, unknown>> { return Promise.resolve({}) }
  protected persist(): Promise<void> { return Promise.resolve() }
}

function appendGuardLimits(session: Session, data: unknown): void {
  ;(session.append as (type: string, payload: unknown, options: { ignorable: true }) => void)(
    'guard/limits',
    data,
    { ignorable: true },
  )
}

async function loopHarness(options: {
  config?: timeoutPolicy.Config
  withUiChatSettings?: unknown
} = {}) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  if (options.withUiChatSettings !== undefined) {
    await ctx.plugin(MemorySettings)
    ctx.get('settings')!.register('ui-chat', z.any(), { base: options.withUiChatSettings } as never)
  }
  const fiber = await ctx.plugin(timeoutPolicy, options.config)
  ctx.tools.register(defineContentToolFixture({
    name: 'ping',
    description: 'ping tool',
    parameters: {},
    execute: async () => [{ type: 'text', text: 'pong' }],
  }))
  const eventsBySession = new Map<Session, SessionEvent[]>()
  ctx.on('session/event', (session, event) => {
    const bucket = eventsBySession.get(session) ?? []
    bucket.push(event)
    eventsBySession.set(session, bucket)
  }, { global: true })
  return { ctx, fiber, eventsOf: (s: Session) => eventsBySession.get(s) ?? [] }
}

function expensiveResponse(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 200, cacheWriteTokens: 100 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function expensiveToolCall(callId: string): StreamChunk[] {
  const id = ToolCallId(callId)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name: 'ping', argumentsDelta: '{}' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'ping', arguments: '{}' } },
    { type: 'usage', usage: { inputTokens: 1000, outputTokens: 500 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

describe('timeout-policy per-turn limits (steps, usd, minutes, warnAt)', () => {
  it('emits zero guard/limit-event records on untouched default sessions', async () => {
    const { ctx, eventsOf } = await loopHarness()
    ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    const agent = await ctx.agentLoop.create(SessionId('default-no-limits'), { provider: 'mock', model: 'mock' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(eventsOf(agent.session).filter(e => e.type === 'guard/limit-event')).toEqual([])
  })

  it('warns at warnAt and stops cleanly with keepInbox when step limit is exceeded', async () => {
    const { ctx, eventsOf } = await loopHarness({ config: { defaultLimits: { steps: 2, warnAt: 0.8 } } })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([
      toolCallResponse('c1', 'ping', {}),
      toolCallResponse('c2', 'ping', {}),
      textResponse('would be step 3'),
      textResponse('queued follow-up survives'),
    ]))
    const agent = await ctx.agentLoop.create(SessionId('step-limit'), { provider: 'mock', model: 'mock' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'next turn' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    const limitEvents = eventsOf(agent.session).filter(e => e.type === 'guard/limit-event')
    expect(limitEvents.map(e => e.data)).toEqual([
      { turn: 1, metric: 'steps', stage: 'warn', current: 2, limit: 2, warnAt: 0.8 },
      { turn: 1, metric: 'steps', stage: 'reached', current: 2, limit: 2, warnAt: 0.8 },
    ])
    const turnEnds = eventsOf(agent.session).filter(e => e.type === 'turn/end')
    expect(turnEnds[0]?.data.reason).toEqual({
      kind: 'aborted',
      reason: { kind: 'hook', reason: 'turn limit reached: 2/2 steps' },
    })
    // Queued follow-up survived via cancel({ ... }, { keepInbox: true }).
    expect(agent.inbox.nextTurn).toHaveLength(1)
  })

  it('enforces USD limit using settings modelPricing and config modelPricing fallback, and handles unpriced/missing routes safely', async () => {
    // 1. Settings pricing covers 'mock/mock' ($1000/MTok in & out -> 1800 weighted = $0.0018/call).
    const h = await loopHarness({
      config: { modelPricing: { other: { inputPerMTok: 1, outputPerMTok: 1 } } },
      withUiChatSettings: {
        modelPricing: {
          'mock/mock': { inputPerMTok: 1000, outputPerMTok: 1000, cacheReadPerMTok: 100, cacheWritePerMTok: 200 },
          badShape: 'not-an-object',
          missingRate: { inputPerMTok: '1' },
        },
      },
    })
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([
      expensiveToolCall('u1'),
      expensiveToolCall('u2'),
      textResponse('unreachable step 3'),
    ]))
    const agent = await h.ctx.agentLoop.create(SessionId('usd-settings'), { provider: 'mock', model: 'mock' })
    // Set limit usd=2.0 warnAt=0.6 (warn >= $1.20): step 1 ($1.50) warns; step 2 ($3.00) reaches >= $2.00.
    appendGuardLimits(agent.session, { usd: 2.0, warnAt: 0.6 })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'spend' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const events = h.eventsOf(agent.session).filter(e => e.type === 'guard/limit-event')
    expect(events.map(e => e.data)).toEqual([
      { turn: 1, metric: 'usd', stage: 'warn', current: 1.5, limit: 2, warnAt: 0.6 },
      { turn: 1, metric: 'usd', stage: 'reached', current: 3, limit: 2, warnAt: 0.6 },
    ])

    // 2. Fallback config.modelPricing by bare model name when settings lack pricing; clearing stops tracking.
    const h2 = await loopHarness({
      config: {
        defaultLimits: { usd: 0.001, warnAt: 0.8 },
        modelPricing: { 'bare-model': { inputPerMTok: 2000, outputPerMTok: 2000 } },
      },
    })
    h2.ctx.llm.registerAdapter(['custom'], new MockAdapter([
      expensiveResponse('hit at turn-stopping'),
      textResponse('unpriced turn'),
    ]))
    const agent2 = await h2.ctx.agentLoop.create(SessionId('usd-config-fallback'), { provider: 'custom', model: 'bare-model' })
    appendGuardLimits(agent2.session, 'not-an-object')
    agent2.followup(createUserMessage({ content: [{ type: 'text', text: 'run' }], source: { kind: 'user' } }))
    await agent2.whenIdle()
    expect(h2.eventsOf(agent2.session).some(e => e.type === 'guard/limit-event' && e.data.metric === 'usd' && e.data.stage === 'reached')).toBe(true)

    // Clear limits via empty guard/limits (like /limits clear) and send turn with assistant/message outside pricing.
    appendGuardLimits(agent2.session, { warnAt: 0.8 })
    agent2.followup(createUserMessage({ content: [{ type: 'text', text: 'after clear' }], source: { kind: 'user' } }))
    await agent2.whenIdle()
    const turn2Limits = h2.eventsOf(agent2.session).filter(e => e.type === 'guard/limit-event' && e.data.turn === 2)
    expect(turn2Limits).toEqual([])
  })

  it('ignores unpriced routes, malformed settings/events, and resolves assistant/message before request/header safely', async () => {
    const h = await loopHarness({
      withUiChatSettings: 'not-an-object',
      config: { defaultLimits: { usd: 10, warnAt: 0.8 }, modelPricing: { 'known/model': { inputPerMTok: 1, outputPerMTok: 1 } } },
    })
    // Empty mock usage + unknown route in config.modelPricing -> 0 cost
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    const agent = await h.ctx.agentLoop.create(SessionId('unpriced-route'), { provider: 'mock', model: 'unknown' })
    // Synthesize out-of-turn assistant/message before turn/start -> ignored safely.
    agent.session.append('assistant/message', {
      turn: 0,
      step: 0,
      message: { id: 'm0' as never, role: 'assistant', content: [], source: { kind: 'model', provider: 'mock', model: 'mock' } },
      stream: [],
    }, { surfaceOp: 'append' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(h.eventsOf(agent.session).filter(e => e.type === 'guard/limit-event')).toEqual([])
  })

  it('arms warn and hard-stop timers for minutes budget, cleans up on disposal, and aborts hanging turn', async () => {
    vi.useFakeTimers()
    const h = await loopHarness({ config: { defaultLimits: { minutes: 0.1, warnAt: 0.5 } } })
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([
      { hangAfter: [{ type: 'block-start', index: 0, blockType: 'text' }] },
      textResponse('ok'),
    ]))
    const agent = await h.ctx.agentLoop.create(SessionId('minutes-limit'), { provider: 'mock', model: 'mock' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hang' }], source: { kind: 'user' } }))

    // 0.1 min = 6000ms; warn at 3000ms; hard stop at 6000ms.
    await vi.advanceTimersByTimeAsync(3100)
    expect(h.eventsOf(agent.session).some(e => e.type === 'guard/limit-event' && e.data.metric === 'minutes' && e.data.stage === 'warn')).toBe(true)

    await vi.advanceTimersByTimeAsync(3100)
    await agent.whenIdle()
    expect(h.eventsOf(agent.session).some(e => e.type === 'guard/limit-event' && e.data.metric === 'minutes' && e.data.stage === 'reached')).toBe(true)
    const ended = h.eventsOf(agent.session).find(e => e.type === 'turn/end')
    expect(ended?.data.reason.kind).toBe('aborted')

    // Dispose while a turn timer is live clears it cleanly.
    const h2 = await loopHarness({ config: { defaultLimits: { minutes: 1, warnAt: 0.8 } } })
    h2.ctx.llm.registerAdapter(['mock'], new MockAdapter([
      { hangAfter: [{ type: 'block-start', index: 0, blockType: 'text' }] },
    ]))
    const a2 = await h2.ctx.agentLoop.create(SessionId('minutes-dispose'), { provider: 'mock', model: 'mock' })
    a2.followup(createUserMessage({ content: [{ type: 'text', text: 'hang' }], source: { kind: 'user' } }))
    await vi.advanceTimersByTimeAsync(50)
    await h2.fiber.dispose()
    a2.cancel({ kind: 'user' })
    await a2.whenIdle()
    vi.useRealTimers()
  })

  it('handles synchronous minutes overflow when clock jumps past 100% between hooks and handles consecutive turn/starts', async () => {
    vi.useFakeTimers()
    const h = await loopHarness({ config: { defaultLimits: { minutes: 0.05, warnAt: 0.95 } } })
    const s = h.ctx.sessions.create(SessionId('clock-jump'))
    s.append('turn/start', { turn: 1 })
    s.append('turn/start', { turn: 2 })
    // Simulate time jump before pre-step by setting system clock forward 5 seconds after turn/start.
    vi.setSystemTime(Date.now() + 5000)
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    const agent = await h.ctx.agentLoop.create(SessionId('clock-jump-2'), { provider: 'mock', model: 'mock' })
    let jumped = false
    h.ctx.on('agent/pre-step', async (_p, next) => {
      if (!jumped) {
        jumped = true
        vi.setSystemTime(Date.now() + 10_000)
      }
      return next()
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'jump' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(h.eventsOf(agent.session).some(e => e.type === 'guard/limit-event' && e.data.metric === 'minutes' && e.data.stage === 'reached')).toBe(true)
    vi.useRealTimers()
  })

  it('covers config/settings edge shapes, partial guard/limits, empty pricing, and timer warn skip on step 2', async () => {
    vi.useFakeTimers()
    // 1. Settings with empty modelPricing and without optional cache rates + guard/limits without warnAt & invalid warnAt.
    const h = await loopHarness({
      withUiChatSettings: { modelPricing: {} },
      config: { defaultLimits: { usd: 5, warnAt: 0.8 }, modelPricing: { 'mock/mock': { inputPerMTok: 1, outputPerMTok: 1 } } },
    })
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    const a1 = await h.ctx.agentLoop.create(SessionId('empty-settings-pricing'), { provider: 'mock', model: 'mock' })
    appendGuardLimits(a1.session, { steps: 5 })
    appendGuardLimits(a1.session, { steps: 5, warnAt: 2 })
    a1.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await a1.whenIdle()

    // 2. Settings pricing without cacheRead/cacheWrite + assistant/message before request/header.
    const h2 = await loopHarness({
      withUiChatSettings: { modelPricing: { 'mock/mock': { inputPerMTok: 1, outputPerMTok: 1 } } },
      config: { defaultLimits: { usd: 5, warnAt: 0.8 } },
    })
    h2.ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    const a2 = await h2.ctx.agentLoop.create(SessionId('no-cache-rates'), { provider: 'mock', model: 'mock' })
    a2.session.append('turn/start', { turn: 99 })
    a2.session.append('assistant/message', {
      turn: 99, step: 1, message: { id: 'm1' as never, role: 'assistant', content: [], source: { kind: 'model', provider: 'mock', model: 'mock' } },
      stream: [], usage: { inputTokens: 100, outputTokens: 50 },
    }, { surfaceOp: 'append' })
    a2.session.append('turn/end', { turn: 99, reason: { kind: 'completed' } })
    a2.session.append('turn/end', { turn: 99, reason: { kind: 'completed' } })
    a2.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await a2.whenIdle()

    // 3. Direct apply(ctx, {}) and out-of-turn hooks (agent without turn/start) + elapsed >= warnMs on step 2.
    const directCtx = new Context()
    await mountAgentLoopTestDependencies(directCtx)
    await directCtx.plugin(AgentLoop, { agents: [] })
    timeoutPolicy.apply(directCtx, {})
    directCtx.tools.register(defineContentToolFixture({
      name: 'ping', description: 'p', parameters: {}, execute: async () => [{ type: 'text', text: 'ok' }],
    }))
    const a3 = await directCtx.agentLoop.create(SessionId('direct-apply'), { provider: 'mock', model: 'mock' })
    await directCtx.tools.execute({ callId: ToolCallId('d1'), name: 'ping', arguments: {}, agent: a3, signal: testToolSignal })
    await directCtx.waterfall('agent/pre-step', { agent: a3, messages: [], turn: 0, step: 1, signal: testToolSignal }, () => Promise.resolve({ kind: 'reject' as const }))
    await directCtx.serial('agent/turn-stopping', { agent: a3, turn: 0, signal: testToolSignal })
    await directCtx.serial('agent/turn-ending', { agent: a3, turn: 0, checkpoint: undefined })

    // 4. Minutes limit where step 2 enters after warn threshold already crossed synchronously.
    const h3 = await loopHarness({ config: { defaultLimits: { minutes: 1, warnAt: 0.5 } } })
    h3.ctx.llm.registerAdapter(['mock'], new MockAdapter([toolCallResponse('m1', 'ping', {}), textResponse('done')]))
    let step2Jumped = false
    h3.ctx.on('agent/pre-step', async ({ step }, next) => {
      if (step === 2 && !step2Jumped) {
        step2Jumped = true
        vi.setSystemTime(Date.now() + 35_000)
      }
      return next()
    })
    const a4 = await h3.ctx.agentLoop.create(SessionId('step2-warn-elapsed'), { provider: 'mock', model: 'mock' })
    a4.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await a4.whenIdle()
    vi.useRealTimers()
  })
})

describe('a delegated child near its limit', () => {
  const NOTICE = 'You are close to the limit of this turn'
  async function runToLimit(id: string, origin?: 'subagent', refuseStep?: number) {
    const h = await loopHarness({ config: { defaultLimits: { steps: 4, warnAt: 0.5 } } })
    h.ctx.on('agent/pre-step', ({ step }, next) => step === refuseStep ? Promise.resolve({ kind: 'reject' as const }) : next(), { global: true })
    h.ctx.llm.registerAdapter(['mock'], new MockAdapter([
      toolCallResponse('p1', 'ping', {}), toolCallResponse('p2', 'ping', {}), toolCallResponse('p3', 'ping', {}), textResponse('report'),
    ]))
    const agent = await h.ctx.agentLoop.create(
      SessionId(id), { provider: 'mock', model: 'mock' }, origin === undefined ? {} : { origin } as never,
    )
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    return h.eventsOf(agent.session).filter(event => event.type === 'user/message' && JSON.stringify(event.data).includes(NOTICE))
  }

  it('is told once to report, and the user\'s own agent is not', async () => {
    expect(await runToLimit('limited-child', 'subagent')).toHaveLength(1)
    expect(await runToLimit('limited-lead')).toHaveLength(0)
  })

  it('is told nothing when another plugin refuses that step', async () => {
    expect(await runToLimit('refused-child', 'subagent', 2)).toHaveLength(0)
  })
})
