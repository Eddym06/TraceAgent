/**
 * What a child may do and whom it asks, with `childApprovals: user`: the
 * parent's own access is copied, narrower access under a parent that acts
 * without asking rejects the child's asks, and a message can change the access.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import CommandRuntime from '@eddym06/traceagent-commands'
import PermissionPresetService from '@eddym06/traceagent-permission-presets'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import { SessionId } from '@eddym06/traceagent-session'
import JsonlSessionPersistence from '@eddym06/traceagent-session-persistence-jsonl'
import * as SubagentSpawn from '@eddym06/traceagent-subagent-spawn-in-process'
import { defineContentToolFixture } from '@eddym06/traceagent-tools'
import ApprovalService from '@eddym06/traceagent-user-approval'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import SubagentRuntime from '../src/index.ts'
import type { ChildApprovals, DelegatedPolicyRequest } from '../src/index.ts'
import { appendDelegatedPolicyOverrides, captureDelegatedPolicyOverrides } from '../src/child-agent.ts'
import * as turnLimits from '../../../guard/timeout-policy/src/index.ts'
import { loadStoredSession } from './persistence-helpers.ts'
import { TestSessionQuery } from './test-session-query.ts'

type Script = ConstructorParameters<typeof MockAdapter>[0]

const roots: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function setup(options: {
  script: Script
  preset: 'workspace-write' | 'full-access'
  mode?: 'agent' | 'manual'
  childApprovals?: ChildApprovals
}) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  const root = mkdtempSync(join(tmpdir(), 'ta-delegated-policy-'))
  roots.push(root)
  ctx.provide('shell', { sandboxMode: 'workspace-write' } as never)
  await ctx.plugin(JsonlSessionPersistence, { root })
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(ApprovalService)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: root })
  await ctx.plugin(PermissionPresetService, {
    presets: {
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
      'full-access': { sandbox: 'danger-full-access', approval: 'ask', asks: 'rules' },
    },
  })
  // A stand-in for the agent-presets projection that names the mode.
  ctx.sessionProjections.register({
    key: 'agentPreset',
    stateVersion: 1,
    stateSchema: { parse: (value: unknown) => value } as never,
    init: () => (options.mode ?? 'agent') as never,
    apply: (state: never) => state,
    wire: { viewSchema: { parse: (value: unknown) => value } as never, view: (state: never) => state },
  } as never)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(SubagentRuntime, { childApprovals: options.childApprovals ?? 'user' })
  await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })
  const ran = vi.fn(async () => [{ type: 'text' as const, text: 'ran' }])
  ctx.tools.register(defineContentToolFixture({ name: 'act', description: 'act', parameters: {}, execute: ran }))
  const asked: string[] = []
  ctx.on('approval/request', (request) => {
    asked.push(String(request.agent.id))
    return Promise.resolve('allowed-once')
  }, { global: true })
  ctx.llm.registerAdapter(['mock'], new MockAdapter(options.script))
  const parent = await ctx.agentLoop.create(SessionId('parent'), { provider: 'mock', model: 'mock' })
  parent.session.append('permission/preset', { preset: options.preset })
  parent.session.append('sandbox/mode', { mode: options.preset === 'full-access' ? 'danger-full-access' : 'workspace-write' })
  parent.session.append('approval/policy', { policy: 'ask' })

  /** Run one child to its end and read back its stored log. */
  const runChild = async (delegatedPolicy?: DelegatedPolicyRequest) => {
    const started = await start(ctx, parent, delegatedPolicy)
    await settled(ctx, started.childId)
    return { childId: started.childId, events: (await loadStoredSession(ctx.sessionPersistence, started.childId)).events }
  }
  return { ctx, parent, ran, asked, runChild }
}

function start(ctx: Context, parent: Agent, delegatedPolicy?: DelegatedPolicyRequest) {
  return ctx.subagents.startContinuable({
    provider: 'spawn',
    label: 'child task',
    request: {
      prompt: [{ type: 'text', text: 'child task' }],
      parent,
      ...delegatedPolicy === undefined ? {} : { delegatedPolicy },
    },
    signal: new AbortController().signal,
  })
}

async function settled(ctx: Context, childId: SessionId): Promise<void> {
  await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 15_000 })
}

function dataOf(events: readonly { type: string; data: unknown }[], type: string): unknown[] {
  return events.filter(event => event.type === type).map(event => event.data)
}

const acts = (): Script => [toolCallResponse('c1', 'act', {}), textResponse('child done')]

describe('a child whose questions reach the user', { timeout: 20_000 }, () => {
  it('acts without questions when its parent does, in Agent mode with Full access', async () => {
    const { runChild, ran, asked } = await setup({ script: acts(), preset: 'full-access' })
    const { events } = await runChild()
    expect(ran).toHaveBeenCalledOnce()
    expect(asked).toEqual([])
    expect(dataOf(events, 'permission/preset')).toEqual([{ preset: 'full-access' }])
    expect(dataOf(events, 'approval/policy')).toEqual([{ policy: 'ask', source: 'delegation' }])
  })

  it('asks the user in Manual mode, even with Full access', async () => {
    const { runChild, ran, asked } = await setup({ script: acts(), preset: 'full-access', mode: 'manual' })
    const { childId } = await runChild()
    expect(asked).toEqual([childId])
    expect(ran).toHaveBeenCalledOnce()
  })

  it('only reads in Manual mode when its questions are rejected', async () => {
    const { runChild, ran, asked } = await setup({
      script: acts(), preset: 'full-access', mode: 'manual', childApprovals: 'reject',
    })
    await runChild()
    expect(asked).toEqual([])
    expect(ran).not.toHaveBeenCalled()
  })

  it('leaves the decision to a parent with Full access that gives it less', async () => {
    const { runChild } = await setup({ script: [textResponse('done')], preset: 'full-access' })
    const { events } = await runChild({ access: 'read-only' })
    expect(dataOf(events, 'permission/preset')).toEqual([])
    expect(dataOf(events, 'sandbox/mode')).toEqual([{ mode: 'read-only', source: 'delegation' }])
    expect(dataOf(events, 'approval/policy')).toEqual([{ policy: 'never', source: 'delegation' }])
  })

  it('still asks the user when a parent without Full access gives it less', async () => {
    const { runChild } = await setup({ script: [textResponse('done')], preset: 'workspace-write' })
    const { events } = await runChild({ access: 'read-only' })
    expect(dataOf(events, 'approval/policy')).toEqual([{ policy: 'ask', source: 'delegation' }])
  })

  it('refuses more access than the parent has, at the start and in a message', async () => {
    const { ctx, parent, runChild } = await setup({ script: [textResponse('done')], preset: 'workspace-write' })
    await expect(start(ctx, parent, { access: 'danger-full-access' })).rejects.toMatchObject({ code: 'ACCESS_WIDER_THAN_PARENT' })
    const { childId } = await runChild()
    const before = (await loadStoredSession(ctx.sessionPersistence, childId)).events.length
    await expect(ctx.subagents.sendMessage(parent, childId, [{ type: 'text', text: 'go' }], {
      signal: new AbortController().signal, access: 'danger-full-access',
    })).rejects.toMatchObject({ code: 'ACCESS_WIDER_THAN_PARENT' })
    expect((await loadStoredSession(ctx.sessionPersistence, childId)).events).toHaveLength(before)
  })

  it('widens a finished child with the message that resumes it', async () => {
    const { ctx, parent, runChild } = await setup({
      script: [textResponse('needs more access'), textResponse('done')], preset: 'full-access',
    })
    const { childId } = await runChild({ access: 'read-only', limits: { steps: 9, warnAt: 0.8 } })
    parent.session.append('guard/limits', { usd: 5, warnAt: 0.8 }, { ignorable: true })
    await ctx.subagents.sendMessage(parent, childId, [{ type: 'text', text: 'try again' }], {
      signal: new AbortController().signal, access: 'danger-full-access',
    })
    await settled(ctx, childId)
    const { events } = await loadStoredSession(ctx.sessionPersistence, childId)
    expect(dataOf(events, 'sandbox/mode').at(-1)).toEqual({ mode: 'danger-full-access', source: 'delegation' })
    expect(dataOf(events, 'approval/policy').at(-1)).toEqual({ policy: 'ask', source: 'delegation' })
    expect(dataOf(events, 'permission/preset')).toEqual([{ preset: 'full-access' }])
    expect(dataOf(events, 'guard/limits')).toEqual([{ steps: 9, warnAt: 0.8 }])
  })

  it('refuses to change the access of the sender\'s own parent', async () => {
    const { ctx, parent } = await setup({ script: [textResponse('done')], preset: 'full-access' })
    let refused: Promise<unknown> | undefined
    ctx.on('agent/created', ({ agent }) => {
      if (agent === parent) return
      refused = ctx.subagents.sendMessage(agent, parent.id, [{ type: 'text', text: 'x' }], {
        signal: new AbortController().signal, access: 'read-only',
      }).then(() => undefined, (error: unknown) => error)
    })
    const { childId } = await start(ctx, parent)
    await settled(ctx, childId)
    expect(await refused).toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('tells the parent which limit stopped the child, and a message gives it another turn', async () => {
    const { ctx, parent, runChild } = await setup({
      script: [
        toolCallResponse('c1', 'act', {}), toolCallResponse('c2', 'act', {}),
        textResponse('noted'), textResponse('finished after all'), textResponse('noted again'),
      ],
      preset: 'full-access',
    })
    await ctx.plugin(turnLimits)
    const { childId } = await runChild({ limits: { steps: 2, warnAt: 0.8 } })
    const told = () => JSON.stringify(parent.session.snapshotEvents().filter(event => event.type === 'user/message'))
    await vi.waitFor(() => { expect(told()).toContain(`Background subagent ${childId} was stopped before it finished: `) })
    expect(told()).toContain('a new message starts another turn')
    await parent.whenIdle()
    await ctx.subagents.sendMessage(parent, childId, [{ type: 'text', text: 'continue' }], { signal: new AbortController().signal })
    await vi.waitFor(() => { expect(told()).toContain(`Background subagent ${childId} finished`) }, { timeout: 15_000 })
    await parent.whenIdle()
  })

  it('applies the smaller of the requested limits and the ones the user set', async () => {
    const { parent, runChild } = await setup({
      script: [textResponse('one'), textResponse('two'), textResponse('three')], preset: 'workspace-write',
    })
    const limits = { steps: 50, minutes: 9, usd: 2, warnAt: 0.7 }
    expect(dataOf((await runChild({ limits })).events, 'guard/limits')).toEqual([limits])
    parent.session.append('guard/limits', { steps: 20, minutes: 30, usd: 1, warnAt: 0.8 }, { ignorable: true })
    expect(dataOf((await runChild({ limits })).events, 'guard/limits')).toEqual([{ steps: 20, minutes: 9, usd: 1, warnAt: 0.7 }])
    expect(dataOf((await runChild()).events, 'guard/limits')).toEqual([{ steps: 20, minutes: 30, usd: 1, warnAt: 0.8 }])
  })
})

describe('the policy captured from a parent', () => {
  /** A parent whose services are only the named ones. */
  const parentWith = (services: Record<string, unknown>) =>
    ({ session: {}, ctx: { get: (name: string) => services[name] } }) as unknown as Agent
  const sandboxPolicy = { resolve: () => ({ mode: 'workspace-write' }), overrideOf: () => undefined }
  const approval = { effectivePolicy: () => 'ask', overrideAutonomyOf: () => 'stepwise' }
  const subagents = { childApprovals: 'user' }

  it('cannot choose access without a sandbox policy', () => {
    expect(() => captureDelegatedPolicyOverrides(parentWith({}), { access: 'read-only' }))
      .toThrow(expect.objectContaining({ code: 'ACCESS_UNAVAILABLE' }))
    expect(captureDelegatedPolicyOverrides(parentWith({}))).toEqual({ sandboxMode: undefined, approvalPolicy: undefined })
  })

  it('copies the autonomy level, and works without access presets', () => {
    const plain = parentWith({ sandboxPolicy, approval, subagents })
    expect(captureDelegatedPolicyOverrides(plain)).toEqual({ sandboxMode: undefined, approvalPolicy: 'ask', autonomy: 'stepwise' })
    expect(captureDelegatedPolicyOverrides(plain, { access: 'read-only' }))
      .toEqual({ sandboxMode: 'read-only', approvalPolicy: 'ask', autonomy: 'stepwise' })
  })

  it('does not copy an access combination that has no preset name', () => {
    const permissionPresets = { limitsOf: () => ({ steps: 5, warnAt: 0.8 }), current: () => 'custom', names: ['full-access'] }
    const custom = parentWith({ sandboxPolicy, approval, subagents, permissionPresets })
    expect(captureDelegatedPolicyOverrides(custom, { limits: { usd: 1, warnAt: 0.9 } }))
      .toEqual({ sandboxMode: undefined, approvalPolicy: 'ask', autonomy: 'stepwise', limits: { steps: 5, usd: 1, warnAt: 0.9 } })
    expect(captureDelegatedPolicyOverrides(custom, { limits: { minutes: 3, warnAt: 0.9 } }).limits)
      .toEqual({ steps: 5, minutes: 3, warnAt: 0.9 })
    const priced = parentWith({ sandboxPolicy, permissionPresets: { limitsOf: () => ({ usd: 2, warnAt: 0.8 }) } })
    expect(captureDelegatedPolicyOverrides(priced, { limits: { usd: 4, warnAt: 0.9 } }).limits).toEqual({ usd: 2, warnAt: 0.9 })
  })

  it('is written to the child\'s log with its autonomy level', () => {
    const append = vi.fn()
    appendDelegatedPolicyOverrides({ append } as never, { sandboxMode: undefined, approvalPolicy: undefined, autonomy: 'stepwise' })
    expect(append.mock.calls).toEqual([['approval/autonomy', { level: 'stepwise' }, { ignorable: true }]])
  })

  it('rejects a child\'s questions when the service is created without a choice', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    let service: SubagentRuntime | undefined
    await ctx.plugin((inner: Context) => { service = new SubagentRuntime(inner) })
    expect(service?.childApprovals).toBe('reject')
    // Plugins that wait for the service mount after it; let them finish before the context closes.
    await new Promise(resolve => setTimeout(resolve, 50))
  })
})
