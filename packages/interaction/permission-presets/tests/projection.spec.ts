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
import ApprovalService from '@eddym06/traceagent-user-approval'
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
