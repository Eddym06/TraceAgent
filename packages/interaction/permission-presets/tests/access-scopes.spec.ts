/**
 * The access scopes behind the composer's Full, Semi and Sandbox selector:
 * `asks: 'rules'` (Full) keeps only the user's confirm-before rules,
 * `asks: 'risky'` (Semi) adds questions for high-risk calls, `asks: 'all'`
 * (Sandbox) keeps every question; plus the live apply and the initial-preset
 * providers the agent-presets roster uses to start each mode on its access.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { Session } from '@eddym06/traceagent-session'
import type { Agent } from '@eddym06/traceagent-agent'
import { createScope } from '@eddym06/traceagent-scope'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import CommandRuntime from '@eddym06/traceagent-commands'
import PermissionPresetService, { PRESET_ASKS } from '@eddym06/traceagent-permission-presets'
import type { Config } from '@eddym06/traceagent-permission-presets'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import ApprovalService from '@eddym06/traceagent-user-approval'

/** The shipped web-app table: Sandbox, Semi Access and Full Access. */
const TABLE: Config = {
  presets: {
    'workspace-write': { sandbox: 'workspace-write', approval: 'ask', asks: 'all' },
    'semi-access': { sandbox: 'danger-full-access', approval: 'ask', asks: 'risky' },
    'full-access': { sandbox: 'danger-full-access', approval: 'ask', asks: 'rules' },
    'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
  },
}

async function harness(config: Config = TABLE) {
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
  await ctx.plugin(PermissionPresetService, config)
  const ran: string[] = []
  for (const name of ['bash', 'write', 'gated']) {
    ctx.tools.register(defineContentToolFixture({
      name, description: name, parameters: {},
      execute: async () => {
        ran.push(name)
        return [{ type: 'text', text: 'ok' }]
      },
    }))
  }
  return { ctx, ran }
}

async function agentFor(ctx: Context, session: Session): Promise<Agent> {
  const agent = { id: session.id, session, inject: vi.fn() } as unknown as Agent
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['commands'] }))
  return agent
}

/** Run one call and report the approval reason it raised, if any. */
async function call(ctx: Context, agent: Agent, name: string, args: Record<string, unknown> = {}) {
  const asked: string[] = []
  const off = ctx.on('approval/request', (request) => {
    asked.push(request.reason ?? '')
    return Promise.resolve('allowed-once' as const)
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

async function sessionOn(ctx: Context, preset: string, id: string) {
  const session = ctx.sessions.create(SessionId(id))
  session.append('turn/start', { turn: 1 })
  ctx.permissionPresets.set(session, preset)
  return { session, agent: await agentFor(ctx, session) }
}

describe('access scopes', () => {
  it('lists the scopes a preset may declare', () => {
    expect(PRESET_ASKS).toEqual(['all', 'risky', 'rules'])
  })

  it('keeps Semi and Full apart although they share one knob bundle', async () => {
    const { ctx } = await harness()
    const semi = (await sessionOn(ctx, 'semi-access', 'semi')).session
    const full = (await sessionOn(ctx, 'full-access', 'full')).session
    expect(ctx.permissionPresets.current(semi)).toBe('semi-access')
    expect(ctx.permissionPresets.current(full)).toBe('full-access')
  })

  it('Full Access runs plain and risky calls, and still asks before git push', async () => {
    const { ctx, ran } = await harness()
    const { agent } = await sessionOn(ctx, 'full-access', 'full-calls')

    expect(await call(ctx, agent, 'bash', { command: 'ls' })).toEqual({ asked: [], isError: false })
    expect(await call(ctx, agent, 'bash', { command: 'curl https://example.com' })).toEqual({ asked: [], isError: false })
    const push = await call(ctx, agent, 'bash', { command: 'git push origin main' })
    expect(push.asked).toEqual(['Confirmation required before running git push (Settings -> Permission)'])
    expect(ran).toEqual(['bash', 'bash', 'bash'])
  })

  it('Full Access turns a downstream question into a run, and keeps a downstream refusal', async () => {
    const { ctx, ran } = await harness()
    const { agent } = await sessionOn(ctx, 'full-access', 'full-downstream')
    const off = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'ask' as const, reason: 'Write outside the workspace' }) : next())
    expect(await call(ctx, agent, 'gated')).toEqual({ asked: [], isError: false })
    off()
    const deny = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'deny' as const, reason: 'blocked upstream' }) : next())
    expect((await call(ctx, agent, 'gated')).isError).toBe(true)
    deny()
    expect(ran).toEqual(['gated'])
  })

  it('Semi Access asks only before risky calls', async () => {
    const { ctx, ran } = await harness()
    const { agent } = await sessionOn(ctx, 'semi-access', 'semi-calls')

    expect(await call(ctx, agent, 'bash', { command: 'ls -la' })).toEqual({ asked: [], isError: false })
    expect(await call(ctx, agent, 'write', { path: 'a.txt' })).toEqual({ asked: [], isError: false })
    expect((await call(ctx, agent, 'bash', { command: 'rm -r build' })).asked).toEqual(['Run rm -r build'])
    expect((await call(ctx, agent, 'bash', { command: 'git push origin main' })).asked)
      .toEqual(['Confirmation required before running git push (Settings -> Permission)'])
    expect(ran).toEqual(['bash', 'write', 'bash', 'bash'])
  })

  it('Semi Access names a risky tool without a command, and grades downstream questions', async () => {
    const { ctx } = await harness()
    const { agent } = await sessionOn(ctx, 'semi-access', 'semi-downstream')
    let reason = 'Write outside the workspace'
    const off = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'ask' as const, reason }) : next())
    // A high-risk downstream question stays a question.
    expect((await call(ctx, agent, 'gated')).asked).toEqual(['Write outside the workspace'])
    // A routine one runs without asking.
    reason = 'Write a.txt'
    expect((await call(ctx, agent, 'gated')).asked).toEqual([])
    off()
    // Another project's conversations are opened by the user, although reading them is a low risk.
    const other = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'ask' as const, reason: 'Read', reasonCode: 'sessions.otherProject' }) : next())
    expect((await call(ctx, agent, 'gated')).asked).toEqual(['Read'])
    other()
    const noReason = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'ask' as const }) : next())
    expect((await call(ctx, agent, 'gated')).asked).toEqual([])
    noReason()
    const deny = ctx.on('tools/pre-execute', (exec, next) =>
      exec.name === 'gated' ? Promise.resolve({ kind: 'deny' as const, reason: 'blocked upstream' }) : next())
    expect((await call(ctx, agent, 'gated')).isError).toBe(true)
    deny()
  })

  it('applies a preset to a live agent without touching the saved default', async () => {
    const { ctx } = await harness()
    const session = ctx.sessions.create(SessionId('live'))
    const agent = await agentFor(ctx, session)
    ctx.permissionPresets.applyLive(agent, 'full-access')
    expect(ctx.permissionPresets.current(session)).toBe('full-access')
    expect(ctx.permissionPresets.defaultPreset).toBe('workspace-write')
    expect(() => { ctx.permissionPresets.applyLive(agent, 'nope') }).toThrow()
  })

  it('starts a fresh session on the first provider answer that names a preset', async () => {
    const { ctx } = await harness()
    const answers: (string | undefined)[] = []
    const first = ctx.permissionPresets.provideInitialPreset(() => answers.shift())
    const second = ctx.permissionPresets.provideInitialPreset(session =>
      String(session.id).startsWith('semi') ? 'semi-access' : undefined)

    answers.push('bogus')
    expect(ctx.permissionPresets.current(ctx.sessions.create(SessionId('semi-1')))).toBe('semi-access')
    answers.push('full-access')
    expect(ctx.permissionPresets.current(ctx.sessions.create(SessionId('semi-2')))).toBe('full-access')
    expect(ctx.permissionPresets.current(ctx.sessions.create(SessionId('plain')))).toBe('workspace-write')

    first()
    second()
    expect(ctx.permissionPresets.current(ctx.sessions.create(SessionId('semi-3')))).toBe('workspace-write')
  })
})
