/**
 * Manual mode's questions: the first use of a tool that acts, the first visit
 * to a site, what is remembered from the log, and what a subagent may do.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { Session } from '@eddym06/traceagent-session'
import type { Agent } from '@eddym06/traceagent-agent'
import { createScope } from '@eddym06/traceagent-scope'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import CommandRuntime from '@eddym06/traceagent-commands'
import PermissionPresetService from '@eddym06/traceagent-permission-presets'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import ApprovalService from '@eddym06/traceagent-user-approval'
import { manualAsk, manualKeys, openedHost } from '../src/manual.ts'

describe('the Manual mode question', () => {
  it('names the host a url opens, and nothing for the user\'s own machine', () => {
    expect(openedHost({ url: 'https://Example.com/a' })).toBe('example.com')
    expect(openedHost({ url: 'example.org' })).toBe('example.org')
    for (const url of ['http://localhost:5173', '127.0.0.1:3000', 'file:///c:/a', 'http://[', '  ', 3]) {
      expect(openedHost({ url })).toBeUndefined()
    }
    expect(openedHost(undefined)).toBeUndefined()
  })

  it('asks about a new tool, a new site, or both, and remembers them by key', () => {
    const free = new Set(['read', 'web_fetch'])
    expect(manualAsk('read', {}, [], free)).toBeUndefined()
    expect(manualAsk('write', {}, ['tool:write'], free)).toBeUndefined()
    expect(manualAsk('write', {}, [], free)?.reasonCode).toBe('manual.firstUse')
    expect(manualAsk('web_fetch', { url: 'a.com' }, [], free)?.reasonCode).toBe('manual.newSite')
    expect(manualAsk('web_fetch', { url: 'a.com' }, ['site:a.com'], free)).toBeUndefined()
    const both = manualAsk('browser_navigate', { url: 'a.com' }, [], free)!
    expect(both.reasonCode).toBe('manual.firstUseAndSite')
    expect(manualKeys(both.reason)).toEqual(['tool:browser_navigate', 'site:a.com'])
    expect(manualKeys('Run rm -rf build')).toEqual([])
    expect(manualKeys(undefined)).toEqual([])
  })
})

async function harness() {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(CommandRuntime)
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('unused') },
    run() { throw new Error('unused') },
    start() { throw new Error('unused') },
  })
  await ctx.plugin(ApprovalService)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: '/ws' })
  await ctx.plugin(PermissionPresetService, {
    presets: {
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
      'full-access': { sandbox: 'danger-full-access', approval: 'ask', asks: 'rules' },
    },
  })
  // A stand-in for the agent-presets projection the gate reads.
  ctx.sessionProjections.register({
    key: 'agentPreset',
    stateVersion: 1,
    stateSchema: { parse: (value: unknown) => value } as never,
    init: () => 'manual' as never,
    apply: (state: never) => state,
    wire: { viewSchema: { parse: (value: unknown) => value } as never, view: (state: never) => state },
  } as never)
  for (const name of ['read', 'write', 'web_fetch', 'bash']) {
    ctx.tools.register(defineContentToolFixture({
      name, description: name, parameters: {},
      execute: async () => [{ type: 'text', text: 'ok' }],
    }))
  }
  return ctx
}

async function agentFor(ctx: Context, session: Session): Promise<Agent> {
  const agent = { id: session.id, session, inject: vi.fn() } as unknown as Agent
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['commands'] }))
  return agent
}

async function call(ctx: Context, agent: Agent, name: string, args: Record<string, unknown> = {}, answer: 'allowed-once' | 'rejected' = 'allowed-once') {
  const asked: string[] = []
  const off = ctx.on('approval/request', (request) => {
    asked.push(request.reason ?? '')
    return Promise.resolve(answer)
  })
  try {
    const result = await ctx.tools.execute({
      callId: ToolCallId(`c-${Math.random()}`), name, arguments: args, agent, signal: new AbortController().signal,
    })
    return { asked, isError: result.isError }
  } finally {
    off()
  }
}

async function sessionOnFullAccess(ctx: Context, id: string, meta?: Parameters<Context['sessions']['create']>[1]) {
  const session = ctx.sessions.create(SessionId(id), meta)
  session.append('turn/start', { turn: 1 })
  ctx.permissionPresets.set(session, 'full-access')
  return await agentFor(ctx, session)
}

describe('a Manual mode session', () => {
  it('asks once per tool and once per site, even on Full access', async () => {
    const ctx = await harness()
    const agent = await sessionOnFullAccess(ctx, 'manual')
    expect((await call(ctx, agent, 'read')).asked).toEqual([])
    expect((await call(ctx, agent, 'write')).asked).toEqual(['Manual mode: first use of write'])
    expect((await call(ctx, agent, 'write')).asked).toEqual([])
    // A low-risk tool is still asked about: no autonomy level answers for the user.
    expect((await call(ctx, agent, 'web_fetch', { url: 'https://a.com' })).asked)
      .toEqual(['Manual mode: first use of web_fetch and first visit to a.com'])
    expect((await call(ctx, agent, 'web_fetch', { url: 'https://a.com/2' })).asked).toEqual([])
    expect((await call(ctx, agent, 'web_fetch', { url: 'https://b.com' })).asked)
      .toEqual(['Manual mode: first visit to b.com'])
  })

  it('asks again after a refusal, and keeps the high-risk question', async () => {
    const ctx = await harness()
    const agent = await sessionOnFullAccess(ctx, 'refused')
    expect((await call(ctx, agent, 'write', {}, 'rejected')).isError).toBe(true)
    expect((await call(ctx, agent, 'write')).asked).toHaveLength(1)
    await call(ctx, agent, 'bash', { command: 'ls' })
    expect((await call(ctx, agent, 'bash', { command: 'ls' })).asked).toEqual([])
    for (const command of ['rm -rf build', 'rm -f -r build', 'rm --recursive build', 'del /s build']) {
      expect((await call(ctx, agent, 'bash', { command })).asked).toEqual([`Run ${command}`])
    }
    expect((await call(ctx, agent, 'bash', { command: 'rm -f notes.txt' })).asked).toEqual([])
  })

  it('asks the user for a delegated subagent whose questions reach them', async () => {
    const ctx = await harness()
    const child = await sessionOnFullAccess(ctx, 'child', { meta: { origin: 'subagent' } } as never)
    expect(await call(ctx, child, 'write')).toEqual({ asked: ['Manual mode: first use of write'], isError: false })
  })

  it('lets a delegated subagent whose questions are rejected only read', async () => {
    const ctx = await harness()
    const child = await sessionOnFullAccess(ctx, 'child', { meta: { origin: 'subagent' } } as never)
    child.session.append('approval/policy', { policy: 'never', source: 'delegation' })
    expect((await call(ctx, child, 'read')).isError).toBe(false)
    expect(await call(ctx, child, 'write')).toEqual({ asked: [], isError: true })
  })
})
