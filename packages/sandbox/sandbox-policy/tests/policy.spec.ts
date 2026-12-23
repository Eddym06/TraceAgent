/**
 * Tests for the sandbox-policy home: the deployment default (mode +
 * workspaceRoot) the service exposes, and the per-session `sandbox/mode`
 * override kit (fold + write path) every enforcing capability reads.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@eddym06/traceagent-session'
import SandboxPolicyService, { SANDBOX_MODES, setSandboxMode } from '@eddym06/traceagent-sandbox-policy'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt, { renderContextSnapshot, renderPrompt } from '@eddym06/traceagent-system-prompt'

async function mounted(config: { mode?: 'read-only' | 'workspace-write' | 'danger-full-access'; workspaceRoot?: string } = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicyService, config)
  return ctx
}

function session(id: string, cwd?: string): Session {
  const sessionId = SessionId(id)
  return Session.create(sessionId, undefined, {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt: 0,
    isSeeded: false,
    ...cwd === undefined ? {} : { cwd },
  })
}

function agentFor(activeSession: Session): Agent {
  return { session: activeSession } as unknown as Agent
}

async function policyContext(ctx: Context, activeSession: Session): Promise<string | undefined> {
  return (await ctx.systemPrompt.assemble({ agent: agentFor(activeSession) }))
    .contexts.find(context => context.name === 'sandbox:policy')?.text
}

describe('SandboxPolicyService', () => {
  it('defaults to read-only under the process cwd', async () => {
    const ctx = await mounted()
    expect(ctx.sandboxPolicy.defaultMode).toBe('read-only')
    expect(ctx.sandboxPolicy.workspaceRoot).toBe(resolve(process.cwd()))
  })

  it('carries a configured mode and resolves the workspace root absolute', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws/../ws/./sub' })
    expect(ctx.sandboxPolicy.defaultMode).toBe('workspace-write')
    expect(ctx.sandboxPolicy.workspaceRoot).toBe(resolve('/ws/../ws/./sub'))
  })

  it('resolves the deployment policy for an agentless call', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    expect(ctx.sandboxPolicy.resolve()).toEqual({
      mode: 'workspace-write',
      workspaceRoot: resolve('/fallback'),
    })
  })

  it('resolves each session mode and cwd together without changing the fallback', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })
    const first = session('sess-first', '/projects/first')
    const second = session('sess-second', '/projects/second')
    setSandboxMode(second, 'read-only')

    expect(ctx.sandboxPolicy.resolve({ session: first })).toEqual({
      mode: 'workspace-write',
      workspaceRoot: resolve('/projects/first'),
      sessionId: 'sess-first',
    })
    expect(ctx.sandboxPolicy.resolve({ session: second })).toEqual({
      mode: 'read-only',
      workspaceRoot: resolve('/projects/second'),
      sessionId: 'sess-second',
    })
    expect(ctx.sandboxPolicy.overrideOf(first)).toBeUndefined()
    expect(ctx.sandboxPolicy.overrideOf(second)).toBe('read-only')
    expect(ctx.sandboxPolicy.resolve()).toEqual({
      mode: 'workspace-write',
      workspaceRoot: resolve('/fallback'),
    })
  })

  it.skipIf(process.platform === 'win32')('resolves a symlink-sensitive session cwd with POSIX component semantics', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ta-policy-cwd-'))
    try {
      const lexical = join(root, 'lexical')
      const physical = join(root, 'physical')
      const child = join(physical, 'child')
      mkdirSync(lexical)
      mkdirSync(child, { recursive: true })
      const link = join(lexical, 'link')
      symlinkSync(child, link, 'dir')
      const cwd = `${link}${sep}..`
      const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/fallback' })

      expect(ctx.sandboxPolicy.resolve({ session: session('sess-symlink-parent', cwd) })).toEqual({
        mode: 'workspace-write',
        workspaceRoot: realpathSync.native(physical),
        sessionId: 'sess-symlink-parent',
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('lets an approved mode outrank the session mode while retaining its root', async () => {
    const ctx = await mounted({ workspaceRoot: '/fallback' })
    const active = session('sess-approved', '/projects/approved')
    setSandboxMode(active, 'read-only')
    expect(ctx.sandboxPolicy.resolve({ session: active, mode: 'danger-full-access' })).toEqual({
      mode: 'danger-full-access',
      workspaceRoot: resolve('/projects/approved'),
      sessionId: 'sess-approved',
    })
  })

  it('uses the configured root when a session has no cwd', async () => {
    const ctx = await mounted({ workspaceRoot: '/fallback' })
    expect(ctx.sandboxPolicy.resolve({ session: session('sess-no-cwd') }).workspaceRoot).toBe(resolve('/fallback'))
  })

  it('rejects a mode outside the closed vocabulary at load', async () => {
    const ctx = new Context()
    // Config validation runs when the fiber activates, and the policy seam
    // requires the projection registry (mandatory injection) to activate.
    await ctx.plugin(SessionProjectionRegistry)
    // schemastery rejects the union violation when the plugin loads.
    await expect(ctx.plugin(SandboxPolicyService, { mode: 'yolo' as never })).rejects.toThrow()
  })

  it('disposes the service and context contribution from a child fiber (HMR safety)', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(SessionProjectionRegistry)
    const fiber = await ctx.plugin(SandboxPolicyService, {})
    expect(ctx.sandboxPolicy).toBeDefined()
    expect(await policyContext(ctx, session('sess-hmr'))).toContain('read-only')
    await fiber.dispose()
    expect(ctx.get('sandboxPolicy')).toBeUndefined()
    expect((await ctx.systemPrompt.assemble()).contexts.find(context => context.name === 'sandbox:policy')).toBeUndefined()
  })
})

describe('sandbox:policy request context', () => {
  async function promptMounted(config: { mode?: 'read-only' | 'workspace-write' | 'danger-full-access'; workspaceRoot?: string } = {}): Promise<Context> {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SandboxPolicyService, config)
    return ctx
  }

  it.each(['read-only', 'workspace-write', 'danger-full-access'] as const)('renders the exact %s policy without a capability inventory', async (mode) => {
    const ctx = await promptMounted({ mode, workspaceRoot: '/fallback' })
    const workspaceRoot = resolve('/projects/current')
    const expected = {
      'read-only': 'Current TraceAgent file policy: read-only. Any available operation enforced by the TraceAgent file sandbox cannot modify files in the standing mode. Do not refuse a required modification from this policy alone: try an available tool normally and follow any denial and escalation guidance it returns.',
      'workspace-write': `Current TraceAgent file policy: workspace-write. Any available operation enforced by the TraceAgent file sandbox may modify files under the session workspace: ${JSON.stringify(workspaceRoot)}. Some platform temporary areas may also be writable.`,
      'danger-full-access': 'Current TraceAgent file policy: danger-full-access. The TraceAgent file sandbox does not restrict file modifications by available operations.',
    } as const

    expect(await policyContext(ctx, session(`sess-${mode}`, '/projects/../projects/current'))).toBe(expected[mode])
  })

  it('keeps the complete rendered prompt byte-stable across TMPDIR changes', async () => {
    const ctx = await promptMounted({ mode: 'workspace-write' })
    const active = session('sess-tmpdir-stability', '/projects/current')
    const previous = process.env.TMPDIR
    try {
      process.env.TMPDIR = '/tmp/first-host-temp'
      const firstAssembly = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
      const firstPrompt = renderPrompt(firstAssembly)
      const firstContext = renderContextSnapshot(firstAssembly)
      process.env.TMPDIR = '/tmp/second-host-temp'
      const secondAssembly = await ctx.systemPrompt.assemble({ agent: agentFor(active) })
      expect(renderPrompt(secondAssembly)).toBe(firstPrompt)
      expect(renderContextSnapshot(secondAssembly)).toBe(firstContext)
      expect(firstContext).not.toContain('host-temp')
    } finally {
      if (previous === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = previous
    }
  })

  it('reflects the latest durable switch on the next assembly and stays byte-stable otherwise', async () => {
    const ctx = await promptMounted()
    const active = session('sess-switch', '/projects/current')
    const first = await policyContext(ctx, active)
    expect(await policyContext(ctx, active)).toBe(first)

    setSandboxMode(active, 'danger-full-access')
    const danger = await policyContext(ctx, active)
    expect(danger).toBe('Current TraceAgent file policy: danger-full-access. The TraceAgent file sandbox does not restrict file modifications by available operations.')
    expect(await policyContext(ctx, active)).toBe(danger)

    setSandboxMode(active, 'workspace-write')
    expect(await policyContext(ctx, active)).toBe(`Current TraceAgent file policy: workspace-write. Any available operation enforced by the TraceAgent file sandbox may modify files under the session workspace: ${JSON.stringify(resolve('/projects/current'))}. Some platform temporary areas may also be writable.`)
  })

  it('reconstructs resumed policy from the session log and omits diagnostics without an agent', async () => {
    const active = session('sess-resume', '/projects/current')
    setSandboxMode(active, 'workspace-write')
    const resumed = Session.create(active.id, active.snapshotEvents(), active.header)
    const ctx = await promptMounted({ mode: 'read-only' })

    expect(await policyContext(ctx, resumed)).toContain('workspace-write')
    expect((await ctx.systemPrompt.assemble()).contexts.find(context => context.name === 'sandbox:policy')?.text).toBe('')
  })
})

describe('the sandbox/mode session kit', () => {
  it('SANDBOX_MODES lists every mode for advertisement and validation', () => {
    expect(SANDBOX_MODES).toEqual(['read-only', 'workspace-write', 'danger-full-access'])
  })

  it('the sandboxMode projection folds to the last switch, or null without one', async () => {
    const ctx = await mounted()
    const session = Session.create(SessionId('sess-fold'))
    expect(ctx.sessionProjections.stateOf(session, 'sandboxMode')).toBeNull()
    setSandboxMode(session, 'workspace-write')
    setSandboxMode(session, 'read-only')
    expect(ctx.sessionProjections.stateOf(session, 'sandboxMode')).toBe('read-only')
  })

  it('setSandboxMode appends exactly one sandbox/mode event per switch', () => {
    const session = Session.create(SessionId('sess-write'))
    setSandboxMode(session, 'danger-full-access')
    const modeEvents = session.snapshotEvents().filter(e => e.type === 'sandbox/mode')
    expect(modeEvents).toHaveLength(1)
    expect(modeEvents[0]?.data).toEqual({ mode: 'danger-full-access' })
  })
})

describe('approveRead', () => {
  // can be an 8.3 short path (C:\Users\RUNNER~1\...), so start from its real path.
  // can be an 8.3 short path (C:\\Users\\RUNNER~1\\...), so start from its real path.
  const outside = resolve(realpathSync.native(tmpdir()), '..', 'traceagent-outside-fixture', 'data', 'notes.txt')
  const asked: string[] = []
  const approval = (outcome: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable' = 'allowed-once') => ({
    approver: {
      request: async (request: { reason: string }) => {
        asked.push(request.reason)
        return outcome
      },
    },
    agent: {},
    callId: 'call-1',
    toolName: 'read',
  })

  it('asks nothing under danger-full-access', async () => {
    const ctx = await mounted({ mode: 'danger-full-access', workspaceRoot: '/ws' })
    asked.length = 0
    await ctx.sandboxPolicy.approveRead({ path: outside, directory: false, approval: approval() })
    expect(asked).toEqual([])
  })

  it('reads the workspace, the temp areas and an isolated root without asking', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    asked.length = 0
    const active = session('sess-free', '/ws')
    await ctx.sandboxPolicy.approveRead({ session: active, path: '/ws/src/a.ts', directory: false, approval: approval() })
    await ctx.sandboxPolicy.approveRead({ session: active, path: join(tmpdir(), 'x.txt'), directory: false, approval: approval() })
    await ctx.sandboxPolicy.approveRead({
      session: active, path: '/views/branch/a.ts', directory: false, workspaceRoot: '/views/branch', approval: approval(),
    })
    expect(asked).toEqual([])
  })

  it('asks once per directory, then allows it for the rest of the session', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    asked.length = 0
    const active = session('sess-grant', '/ws')
    await ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval() })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(resolve(outside, '..'))
    await ctx.sandboxPolicy.approveRead({ session: active, path: join(outside, '..', 'other.txt'), directory: false, approval: approval() })
    await ctx.sandboxPolicy.approveRead({ session: active, path: join(outside, '..', 'deep', 'more.txt'), directory: false, approval: approval() })
    expect(asked).toHaveLength(1)
    await ctx.sandboxPolicy.approveRead({ session: active, path: resolve(outside, '..', '..', 'sibling'), directory: true, approval: approval() })
    expect(asked).toHaveLength(2)
    // Another session does not inherit the grant.
    await ctx.sandboxPolicy.approveRead({ session: session('sess-other', '/ws'), path: outside, directory: false, approval: approval() })
    expect(asked).toHaveLength(3)
  })

  it('projects approved read directories and revokes one back to asking', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    asked.length = 0
    const active = session('sess-revoke', '/ws')
    const directory = resolve(outside, '..')
    await ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval() })
    expect(ctx.sandboxPolicy.readGrants(active)).toEqual([directory])
    expect(ctx.sessionProjections.stateOf(active, 'sandboxReadGrants')).toEqual([directory])
    expect(ctx.sessionProjections.snapshot(active, ['sandboxReadGrants']).values).toEqual({
      sandboxReadGrants: [directory],
    })

    expect(ctx.sandboxPolicy.revokeRead(active, directory)).toBe(true)
    expect(ctx.sandboxPolicy.readGrants(active)).toEqual([])
    expect(ctx.sessionProjections.stateOf(active, 'sandboxReadGrants')).toEqual([])
    expect(ctx.sessionProjections.snapshot(active, ['sandboxReadGrants']).values).toEqual({
      sandboxReadGrants: [],
    })
    // Revoking an absent directory is a no-op, not a second event.
    expect(ctx.sandboxPolicy.revokeRead(active, directory)).toBe(false)
    const grantsEvents = active.snapshotEvents().filter(event => event.type === 'sandbox/read-grants')
    expect(grantsEvents.map(event => event.data)).toEqual([
      { directories: [directory] },
      { directories: [] },
    ])

    await ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval() })
    expect(asked).toHaveLength(2)
  })

  it('does not treat a sibling that shares the workspace prefix as inside it', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    asked.length = 0
    await ctx.sandboxPolicy.approveRead({ session: session('sess-prefix', '/ws'), path: '/ws-secret/a.txt', directory: false, approval: approval() })
    expect(asked).toHaveLength(1)
  })

  it('fails closed on rejection, cancellation and a missing channel, without remembering anything', async () => {
    const ctx = await mounted({ mode: 'read-only', workspaceRoot: '/ws' })
    const active = session('sess-deny', '/ws')
    await expect(ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval('rejected') }))
      .rejects.toThrow('the user rejected escalating this read')
    await expect(ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval('cancelled') }))
      .rejects.toThrow('was cancelled')
    await expect(ctx.sandboxPolicy.approveRead({
      session: active, path: outside, directory: false, approval: { ...approval(), approver: undefined },
    })).rejects.toThrow('no approval service is composed')
    asked.length = 0
    await ctx.sandboxPolicy.approveRead({ session: active, path: outside, directory: false, approval: approval() })
    expect(asked).toHaveLength(1)
  })

  it('asks every time for an agentless call, which has no session to remember a grant in', async () => {
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    asked.length = 0
    await ctx.sandboxPolicy.approveRead({ path: outside, directory: false, approval: approval() })
    await ctx.sandboxPolicy.approveRead({ path: outside, directory: false, approval: approval() })
    expect(asked).toHaveLength(2)
  })
})

describe('trustReadRoot', () => {
  it('reads an installed directory without asking until every owner withdraws it', async () => {
    const root = resolve(realpathSync.native(tmpdir()), '..', 'traceagent-installed-fixture')
    const path = join(root, 'guide', 'notes.md')
    const reasons: string[] = []
    const approval = {
      approver: { request: async (request: { reason: string }) => { reasons.push(request.reason); return 'allowed-once' as const } },
      agent: {},
      callId: 'call-1',
      toolName: 'read',
    }
    const ctx = await mounted({ mode: 'workspace-write', workspaceRoot: '/ws' })
    const read = () => ctx.sandboxPolicy.approveRead({ path, directory: false, approval })
    const first = ctx.sandboxPolicy.trustReadRoot(root)
    const second = ctx.sandboxPolicy.trustReadRoot(root)
    await read()
    first()
    await read()
    expect(reasons).toHaveLength(0)
    second()
    // A disposer that runs again finds nothing left to withdraw.
    second()
    await read()
    expect(reasons).toHaveLength(1)
  })
})
