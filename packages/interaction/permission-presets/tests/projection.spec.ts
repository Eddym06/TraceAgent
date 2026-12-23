/**
 * The `permissions` projection unit and the `/permission` command: mounting
 * the permission service beside the projection registry serves the whole
 * select (table options + effective current value, `custom` appended exactly
 * while derived) folded from permission events over the composition defaults;
 * the command child registers `/permission` whose handler switches
 * through `permission.set` (bare invocation reports, unknown names error);
 * compositions without either registry are unaffected; unmounting the
 * service removes the key (HMR safety).
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { Session } from '@eddym06/traceagent-session'
import type { Agent } from '@eddym06/traceagent-agent'
import { createScope } from '@eddym06/traceagent-scope'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import CommandRuntime from '@eddym06/traceagent-commands'
import PermissionPresetService, { PERMISSION_SETTINGS_NAMESPACE } from '@eddym06/traceagent-permission-presets'
import type { Config } from '@eddym06/traceagent-permission-presets'
import SandboxPolicyService from '@eddym06/traceagent-sandbox-policy'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@eddym06/traceagent-tools'
import { ToolCallId } from '@eddym06/traceagent-llm'
import ApprovalService, { type ApprovalOutcome } from '@eddym06/traceagent-user-approval'
import { SettingsProvider } from '@eddym06/traceagent-settings'
import type { SettingsNamespace } from '@eddym06/traceagent-settings'

/** Writable memory provider for the preset-memory command specs. */
class MemorySettings extends SettingsProvider {
  readonly doc: Record<string, unknown> = {}
  readonly writable = true

  protected load(): Promise<Record<string, unknown>> {
    return Promise.resolve(structuredClone(this.doc))
  }

  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc[ns] = structuredClone(section)
    return Promise.resolve()
  }
}

/** Settings provider whose write always fails, for the best-effort warning path. */
class FailingSettings extends MemorySettings {
  protected override persist(): Promise<void> {
    return Promise.reject(new Error('settings disk full'))
  }
}

async function harness(options: {
  withPermission?: boolean
  config?: Config
  settings?: 'memory' | 'failing'
} = {}): Promise<{ ctx: Context; session: Session }> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(CommandRuntime)
  ctx.provide('shell', {
    sandboxMode: 'workspace-write',
    resolve() { throw new Error('permission tests do not execute bash') },
    run() { throw new Error('permission tests do not execute bash') },
    start() { throw new Error('permission tests do not execute bash') },
  })
  await ctx.plugin(ApprovalService)
  await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: '/ws' })
  if (options.settings === 'memory') await ctx.plugin(MemorySettings)
  if (options.settings === 'failing') await ctx.plugin(FailingSettings)
  if (options.withPermission !== false) await ctx.plugin(PermissionPresetService, options.config ?? {})
  return { ctx, session: ctx.sessions.create(SessionId('perm-projected')) }
}

/** Mint a scoped agent over a live session (the command executor's addressing shape). */
async function agentFor(ctx: Context, session: Session) {
  const inject = vi.fn<Agent['inject']>()
  const agent = { id: session.id, session, inject } as unknown as Agent
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['commands'] }))
  return { agent, inject }
}

describe('permissions projection unit', () => {
  it('serves the pinned new-session default select', async () => {
    const { ctx, session } = await harness()
    const value = ctx.sessionProjections.snapshot(session).values.permissions
    expect(value).toMatchObject({ currentValue: 'workspace-write' })
    expect(value?.options.map(option => option.value)).toEqual(['workspace-write', 'danger-full-access'])
  })

  it('folds the knob events and notifies the change feed per knob append', async () => {
    const { ctx, session } = await harness()
    const changes: { key: string; value: unknown; seq: number }[] = []
    ctx.sessionProjections.onChanged((_session, key, value, seq) => {
      changes.push({ key, value, seq })
    })
    ctx.permissionPresets.set(session, 'danger-full-access')
    const permissionChanges = changes.filter(change => change.key === 'permissions')
    expect(permissionChanges).toHaveLength(3)
    expect(permissionChanges.at(-1)).toMatchObject({ key: 'permissions', value: { currentValue: 'danger-full-access' } })
    session.append('turn/start', { turn: 1 })
    expect(changes).toHaveLength(3)
  })

  it('appends custom as a current-only option when the knobs match no preset', async () => {
    const { ctx, session } = await harness()
    session.append('sandbox/mode', { mode: 'read-only' })
    const value = ctx.sessionProjections.snapshot(session).values.permissions
    expect(value?.currentValue).toBe('custom')
    expect(value?.options.at(-1)).toMatchObject({ value: 'custom', name: 'Custom' })
  })

  it('has no permissions key without the service, and drops it on unload (HMR safety)', async () => {
    const { ctx, session } = await harness({ withPermission: false })
    expect('permissions' in ctx.sessionProjections.snapshot(session).values).toBe(false)
    const fiber = await ctx.plugin(PermissionPresetService, {})
    expect(ctx.sessionProjections.snapshot(session).values.permissions)
      .toMatchObject({ currentValue: 'workspace-write' })
    await fiber.dispose()
    expect('permissions' in ctx.sessionProjections.snapshot(session).values).toBe(false)
  })
})

describe('/permission command', () => {
  it('switches through permission.set and logs the lifecycle pair', async () => {
    const { ctx, session } = await harness()
    const { agent, inject } = await agentFor(ctx, session)
    const execution = await ctx.commands.execute(agent, '/permission danger-full-access', [], new AbortController().signal)
    expect(execution?.result).toEqual({ kind: 'success', text: 'preset danger-full-access' })
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
    expect(inject.mock.calls[0]?.[0]).toMatchObject({
      content: [{
        type: 'text',
        text: 'The approval policy changed from "ask" to "never" (changed by the user).',
      }],
    })
    const run = session.snapshotEvents().find(event => event.type === 'command/run')
    expect(run?.data).toMatchObject({ name: 'permission', args: ' danger-full-access' })
  })

  it('remembers a switched preset as the default but skips a no-op selection', async () => {
    const { ctx, session } = await harness({ settings: 'memory' })
    const { agent } = await agentFor(ctx, session)
    const update = vi.spyOn(ctx.settings, 'update')
    await ctx.commands.execute(agent, '/permission workspace-write', [], new AbortController().signal)
    expect(update).not.toHaveBeenCalled()
    await ctx.commands.execute(agent, '/permission danger-full-access', [], new AbortController().signal)
    expect(update).toHaveBeenCalledWith(PERMISSION_SETTINGS_NAMESPACE, { defaultPreset: 'danger-full-access' })
    await vi.waitFor(() => { expect(ctx.permissionPresets.defaultPreset).toBe('danger-full-access') })
  })

  it('keeps the session switch when remembering the default fails', async () => {
    const { ctx, session } = await harness({ settings: 'failing' })
    const { agent } = await agentFor(ctx, session)
    const warnings: unknown[] = []
    ctx.logger.warn = ((...args: unknown[]) => { warnings.push(args) }) as typeof ctx.logger.warn
    const execution = await ctx.commands.execute(agent, '/permission danger-full-access', [], new AbortController().signal)
    expect(execution?.result).toEqual({ kind: 'success', text: 'preset danger-full-access' })
    await vi.waitFor(() => { expect(warnings).toHaveLength(1) })
    expect(ctx.permissionPresets.current(session)).toBe('danger-full-access')
  })

  it('reports the current preset and the table on bare invocation', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    const execution = await ctx.commands.execute(agent, '/permission', [], new AbortController().signal)
    expect(execution?.result).toEqual({
      kind: 'success',
      text: 'current preset workspace-write (available: workspace-write, danger-full-access)',
    })
    expect(session.snapshotEvents().filter(event => event.type === 'permission/preset')).toHaveLength(1)
  })

  it('rejects an unknown preset without touching the log', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    const before = session.snapshotEvents().filter(event =>
      event.type !== 'command/run' && event.type !== 'command/done')
    const execution = await ctx.commands.execute(agent, '/permission yolo', [], new AbortController().signal)
    // The error text carries the same no-self-labelling rule as the success
    // texts: `permission · unknown preset "yolo" (…)`, not `unknown permission
    // preset`, which the row's own title already says.
    expect(execution?.result).toEqual({
      kind: 'error',
      text: 'unknown preset "yolo" (available: workspace-write, danger-full-access)',
    })
    expect(session.snapshotEvents().filter(event =>
      event.type !== 'command/run' && event.type !== 'command/done')).toEqual(before)
  })
})

describe('/sandbox command', () => {
  it('reports the approved folders and revokes one by its full path', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    const folder = join(tmpdir(), 'traceagent-approved folder')
    const other = join(tmpdir(), 'traceagent-other-folder')
    session.append('sandbox/read-grants', { directories: [folder, other] })
    const empty = await ctx.commands.execute(agent, '/sandbox', [], new AbortController().signal)
    expect(empty?.result).toEqual({ kind: 'success', text: `approved folders: ${folder}, ${other}` })
    const revoked = await ctx.commands.execute(agent, `/sandbox revoke ${folder}`, [], new AbortController().signal)
    expect(revoked?.result).toEqual({ kind: 'success', text: `revoked ${folder}` })
    expect(ctx.sessionProjections.stateOf(session, 'sandboxReadGrants')).toEqual([other])
    // `list` is an explicit alias for the bare invocation.
    expect((await ctx.commands.execute(agent, '/sandbox list', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: `approved folders: ${other}` })
  })

  it('reports an empty list, usage errors, and unknown folders', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)
    expect((await ctx.commands.execute(agent, '/sandbox', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'no approved folders' })
    expect((await ctx.commands.execute(agent, '/sandbox forget /tmp', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'usage: /sandbox [revoke <directory>]' })
    expect((await ctx.commands.execute(agent, '/sandbox revoke /not/approved', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'not an approved folder: /not/approved' })
  })
})

describe('/autonomy, /limits, and stepwise executor enforcement', () => {
  it('folds approval/autonomy and guard/limits into permissions projection and supports commands', async () => {
    const { ctx, session } = await harness()
    const { agent } = await agentFor(ctx, session)

    expect((await ctx.commands.execute(agent, '/autonomy', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'current autonomy autonomous (available: stepwise, guided, autonomous)' })
    expect((await ctx.commands.execute(agent, '/autonomy invalid', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'unknown autonomy "invalid" (available: stepwise, guided, autonomous)' })

    await ctx.commands.execute(agent, '/permission danger-full-access', [], new AbortController().signal)
    expect((await ctx.commands.execute(agent, '/autonomy stepwise', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'autonomy stepwise' })
    expect(ctx.permissionPresets.current(session)).toBe('workspace-write')
    expect(ctx.sessionProjections.snapshot(session).values.permissions).toMatchObject({
      currentValue: 'workspace-write',
      autonomy: 'stepwise',
    })

    // Custom preset table without 'workspace-write' falls back to setApprovalForAgent(agent, 'ask').
    const { ctx: customCtx } = await harness({
      config: { presets: { yolo: { sandbox: 'danger-full-access', approval: 'never' } }, defaultPreset: 'yolo' },
    })
    const customSession = customCtx.sessions.create(SessionId('custom-autonomy'))
    const { agent: customAgent } = await agentFor(customCtx, customSession)
    await customCtx.commands.execute(customAgent, '/autonomy autonomous', [], new AbortController().signal)
    expect(customCtx.sessionProjections.stateOf(customSession, 'permissions')?.approval).toBe('ask')
    expect(customCtx.sessionProjections.snapshot(customSession).values.permissions?.autonomy).toBe('autonomous')

    expect((await ctx.commands.execute(agent, '/limits', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'no turn limits configured' })
    expect((await ctx.commands.execute(agent, '/limits bad', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'usage: /limits [minutes=<n>] [steps=<n>] [usd=<n>] [warn=<50..95>] | clear' })
    expect((await ctx.commands.execute(agent, '/limits minutes=0', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'minutes must be greater than 0' })
    expect((await ctx.commands.execute(agent, '/limits steps=1.5', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'steps must be a positive integer' })
    expect((await ctx.commands.execute(agent, '/limits usd=-2', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'usd must be greater than 0' })
    expect((await ctx.commands.execute(agent, '/limits warn=20', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'warn must be between 50% and 95%' })
    expect((await ctx.commands.execute(agent, '/limits warn=80', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'usage: /limits [minutes=<n>] [steps=<n>] [usd=<n>] [warn=<50..95>] | clear' })
    expect((await ctx.commands.execute(agent, '/limits minutes=nan', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'error', text: 'usage: /limits [minutes=<n>] [steps=<n>] [usd=<n>] [warn=<50..95>] | clear' })

    expect((await ctx.commands.execute(agent, '/limits minutes=5 warn=0.8', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'limits 5 min · warn 80%' })
    expect((await ctx.commands.execute(agent, '/limits steps=10', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'limits 10 steps · warn 80%' })
    expect((await ctx.commands.execute(agent, '/limits usd=1.5', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'limits $1.50 · warn 80%' })
    expect((await ctx.commands.execute(agent, '/limits minutes=30 steps=100 usd=2.5 warn=85', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'limits 30 min · 100 steps · $2.50 · warn 85%' })
    expect((await ctx.commands.execute(agent, '/limits', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'limits 30 min · 100 steps · $2.50 · warn 85%' })
    expect(ctx.sessionProjections.snapshot(session).values.permissions?.limits).toEqual({
      minutes: 30, steps: 100, usd: 2.5, warnAt: 0.85,
    })

    expect((await ctx.commands.execute(agent, '/limits clear', [], new AbortController().signal))?.result)
      .toEqual({ kind: 'success', text: 'turn limits cleared' })
    expect(ctx.sessionProjections.snapshot(session).values.permissions?.limits).toBeUndefined()
  })

  it('enforces stepwise autonomy directly in ToolRuntime before mutating/shell execution', async () => {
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
    await ctx.plugin(PermissionPresetService, {})

    let writeExecutions = 0
    ctx.tools.register(defineContentToolFixture({
      name: 'write', description: 'write', parameters: {},
      execute: async () => {
        writeExecutions += 1
        return [{ type: 'text', text: 'wrote file' }]
      },
    }))
    ctx.tools.register(defineContentToolFixture({
      name: 'read', description: 'read', parameters: {},
      execute: async () => [{ type: 'text', text: 'read ok' }],
    }))

    const session = ctx.sessions.create(SessionId('stepwise-exec'))
    session.append('turn/start', { turn: 1 })
    const { agent } = await agentFor(ctx, session)

    // Guided default runs write without prompting.
    const guidedWrite = await ctx.tools.execute({
      callId: ToolCallId('w0'), name: 'write', arguments: {}, agent, signal: new AbortController().signal,
    })
    expect(guidedWrite.isError).toBe(false)
    expect(writeExecutions).toBe(1)

    // Switch to stepwise: write is gated and denied when rejected.
    await ctx.commands.execute(agent, '/autonomy stepwise', [], new AbortController().signal)
    let nextOutcome: ApprovalOutcome = 'rejected'
    const offApproval = ctx.on('approval/request', () => Promise.resolve(nextOutcome))

    const deniedWrite = await ctx.tools.execute({
      callId: ToolCallId('w1'), name: 'write', arguments: {}, agent, signal: new AbortController().signal,
    })
    expect(deniedWrite.isError).toBe(true)
    expect(writeExecutions).toBe(1)

    // Read remains unprompted in stepwise.
    const readRes = await ctx.tools.execute({
      callId: ToolCallId('r1'), name: 'read', arguments: {}, agent, signal: new AbortController().signal,
    })
    expect(readRes.isError).toBe(false)

    // Allowed write runs.
    nextOutcome = 'allowed-once'
    const allowedWrite = await ctx.tools.execute({
      callId: ToolCallId('w2'), name: 'write', arguments: {}, agent, signal: new AbortController().signal,
    })
    expect(allowedWrite.isError).toBe(false)
    expect(writeExecutions).toBe(2)

    // Existing deny decision from another pre-execute listener is preserved.
    const offDeny = ctx.on('tools/pre-execute', () => Promise.resolve({ kind: 'deny' as const, reason: 'blocked upstream' }))
    const upstreamDenied = await ctx.tools.execute({
      callId: ToolCallId('w3'), name: 'write', arguments: {}, agent, signal: new AbortController().signal,
    })
    expect(upstreamDenied.isError).toBe(true)
    expect(upstreamDenied.content[0]).toMatchObject({ text: 'Error: blocked upstream' })
    offDeny()

    // Agent-less call delegates without crashing.
    const agentless = await ctx.tools.execute({
      callId: ToolCallId('w4'), name: 'write', arguments: {}, signal: new AbortController().signal,
    })
    expect(agentless.isError).toBe(false)
    offApproval()
  })
  it('asks once for a whole run_chain and reads every step for the confirm rules', async () => {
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
    await ctx.plugin(PermissionPresetService, {})

    const ran: string[] = []
    ctx.tools.register(defineContentToolFixture({
      name: 'bash', description: 'bash', parameters: { command: { type: 'string', required: true } },
      execute: async (args) => {
        ran.push(args.command)
        return [{ type: 'text', text: 'ok' }]
      },
    }))
    ctx.tools.register(defineContentToolFixture({
      name: 'run_chain',
      description: 'chain',
      parameters: { steps: { type: 'array', items: { type: 'object', additionalProperties: true } }, recipe: { type: 'string' } },
      execute: async (args, exec) => {
        for (const [index, step] of ((args.steps ?? []) as Array<{ command: string }>).entries()) {
          await ctx.tools.execute({
            callId: ToolCallId(`${exec.callId}:${String(index)}`), rootCallId: exec.rootCallId, name: 'bash',
            arguments: { command: step.command },
            ...exec.agent === undefined ? {} : { agent: exec.agent },
            parent: exec.token,
            signal: exec.signal,
          })
        }
        return [{ type: 'text', text: 'chain done' }]
      },
    }))

    ctx.tools.register(defineContentToolFixture({
      name: 'bisect',
      description: 'bisect',
      parameters: { command: { type: 'string', required: true }, setup: { type: 'string' }, good: { type: 'string', required: true } },
      execute: async (_args, exec) => {
        await ctx.tools.execute({
          callId: ToolCallId(`${exec.callId}:bisect`), rootCallId: exec.rootCallId, name: 'bash',
          arguments: { command: 'bisect script' },
          ...exec.agent === undefined ? {} : { agent: exec.agent },
          parent: exec.token,
          signal: exec.signal,
        })
        return [{ type: 'text', text: 'bisect done' }]
      },
    }))

    ctx.tools.register(defineContentToolFixture({
      name: 'ci_doctor',
      description: 'ci_doctor',
      parameters: { branch: { type: 'string' } },
      execute: async (_args, exec) => {
        for (const command of ['gh run list', 'gh run view 1 --log-failed']) {
          await ctx.tools.execute({
            callId: ToolCallId(`${exec.callId}:${command}`), rootCallId: exec.rootCallId, name: 'bash',
            arguments: { command },
            ...exec.agent === undefined ? {} : { agent: exec.agent },
            parent: exec.token,
            signal: exec.signal,
          })
        }
        return [{ type: 'text', text: 'ci read' }]
      },
    }))

    ctx.tools.register(defineContentToolFixture({
      name: 'probe',
      description: 'probe',
      parameters: { language: { type: 'string' }, code: { type: 'string' } },
      execute: async (_args, exec) => {
        await ctx.tools.execute({
          callId: ToolCallId(`${exec.callId}:probe`), rootCallId: exec.rootCallId, name: 'bash',
          arguments: { command: 'build and run' },
          ...exec.agent === undefined ? {} : { agent: exec.agent },
          parent: exec.token,
          signal: exec.signal,
        })
        return [{ type: 'text', text: 'probed' }]
      },
    }))

    ctx.tools.register(defineContentToolFixture({
      name: 'perf_profile',
      description: 'perf_profile',
      parameters: { command: { type: 'string', required: true } },
      execute: async (_args, exec) => {
        await ctx.tools.execute({
          callId: ToolCallId(`${exec.callId}:perf`), rootCallId: exec.rootCallId, name: 'bash',
          arguments: { command: 'profile script' },
          ...exec.agent === undefined ? {} : { agent: exec.agent },
          parent: exec.token,
          signal: exec.signal,
        })
        return [{ type: 'text', text: 'profiled' }]
      },
    }))

    ctx.tools.register(defineContentToolFixture({
      name: 'envyclock_run',
      description: 'envyclock_run',
      parameters: { command: { type: 'string', required: true } },
      execute: async () => [{ type: 'text', text: 'ran' }],
    }))
    ctx.tools.register(defineContentToolFixture({
      name: 'preview_change',
      description: 'preview_change',
      parameters: { command: { type: 'string', required: true } },
      execute: async () => [{ type: 'text', text: 'ran' }],
    }))

    const session = ctx.sessions.create(SessionId('chain-exec'))
    session.append('turn/start', { turn: 1 })
    const { agent } = await agentFor(ctx, session)
    const asked: string[] = []
    let outcome: ApprovalOutcome = 'allowed-once'
    const offApproval = ctx.on('approval/request', (request: { toolName?: string }) => {
      asked.push(String(request.toolName))
      return Promise.resolve(outcome)
    })
    const call = async (id: string, name: string, args: unknown) => await ctx.tools.execute({
      callId: ToolCallId(id), name, arguments: args, agent, signal: new AbortController().signal,
    })

    // Guided: a push hidden in the middle of a chain asks before anything runs.
    outcome = 'rejected'
    const pushed = await call('c1', 'run_chain', { steps: [{ command: 'git add .' }, { command: 'git push' }] })
    expect(pushed.isError).toBe(true)
    expect(ran).toEqual([])
    expect(asked).toHaveLength(1)

    // So does a push that a command with stored values would do.
    expect((await call('c1b', 'envyclock_run', { command: 'git push' })).isError).toBe(true)
    expect(asked.pop()).toBe('envyclock_run')

    // And one in the command that would start an app for a preview.
    expect((await call('c1c', 'preview_change', { command: 'git push' })).isError).toBe(true)
    expect(asked.pop()).toBe('preview_change')

    // A recipe has no steps to read and runs without a confirm ask.
    expect((await call('c2', 'run_chain', { recipe: 'git_status' })).isError).toBe(false)
    expect(asked).toHaveLength(1)

    // Stepwise: the chain asks once, then its steps run without asking again.
    await ctx.commands.execute(agent, '/autonomy stepwise', [], new AbortController().signal)
    outcome = 'allowed-once'
    const chain = await call('c3', 'run_chain', { steps: [{ command: 'make build' }, { command: 'make test' }] })
    expect(chain.isError).toBe(false)
    expect(ran).toEqual(['make build', 'make test'])
    expect(asked).toHaveLength(2)

    // Once the chain is over, a call naming it as its root asks like any other shell call.
    const late = await ctx.tools.execute({
      callId: ToolCallId('late'), rootCallId: ToolCallId('c3'), name: 'bash', arguments: { command: 'echo late' },
      agent, parent: 'token' as never, signal: new AbortController().signal,
    })
    expect(late.isError).toBe(false)
    expect(asked).toHaveLength(3)

    // bisect is asked about once too, and a push in its setup asks before it starts.
    await ctx.commands.execute(agent, '/autonomy guided', [], new AbortController().signal)
    outcome = 'rejected'
    const pushedSetup = await call('b1', 'bisect', { command: 'make test', setup: 'git push', good: 'v1' })
    expect(pushedSetup.isError).toBe(true)
    expect(asked).toHaveLength(4)
    await ctx.commands.execute(agent, '/autonomy stepwise', [], new AbortController().signal)
    outcome = 'allowed-once'
    ran.length = 0
    expect((await call('b2', 'bisect', { command: 'make test', good: 'v1' })).isError).toBe(false)
    expect(ran).toEqual(['bisect script'])
    expect(asked).toHaveLength(5)

    // ci_doctor is asked about once under stepwise, and its gh commands run without asking again.
    ran.length = 0
    expect((await call('d1', 'ci_doctor', { branch: 'main' })).isError).toBe(false)
    expect(ran).toEqual(['gh run list', 'gh run view 1 --log-failed'])
    expect(asked).toHaveLength(6)

    // probe is asked about once under stepwise, and the shell call that builds a compiled snippet does not ask again.
    ran.length = 0
    expect((await call('p1', 'probe', { language: 'c', code: 'int main(void) { return 0; }' })).isError).toBe(false)
    expect(ran).toEqual(['build and run'])
    expect(asked).toHaveLength(7)

    // perf_profile is asked about once under stepwise, and the shell call that runs the profiler does not ask again.
    ran.length = 0
    expect((await call('f1', 'perf_profile', { command: 'node bench.js' })).isError).toBe(false)
    expect(ran).toEqual(['profile script'])
    expect(asked).toHaveLength(8)
    offApproval()
  })
})
