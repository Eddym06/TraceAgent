import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import SessionStore, { type Session, type SessionEvent } from '@eddym06/traceagent-session'
import InvariantRegistry, { InvariantError } from '@eddym06/traceagent-invariants'
import * as SandboxPolicyInvariant from '@eddym06/traceagent-sandbox-policy/invariant'

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(InvariantRegistry, { enabled: true })
  await ctx.plugin(SandboxPolicyInvariant)
  return ctx
}

function modeEvent(mode: string): SessionEvent {
  return { type: 'sandbox/mode', seq: 0, time: 0, data: { mode } } as SessionEvent
}

function grantsEvent(directories: string[]): SessionEvent {
  return { type: 'sandbox/read-grants', seq: 0, time: 0, data: { directories } } as SessionEvent
}

describe('sandbox-policy invariants', () => {
  it.each(['read-only', 'workspace-write', 'danger-full-access'])(
    'accepts the durable %s mode',
    async (mode) => {
      const ctx = await setup()
      expect(() => { ctx.emit('session/event', {} as Session, modeEvent(mode)) }).not.toThrow()
    },
  )

  it('accepts an absolute, de-duplicated read-grant list', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('session/event', {} as Session, grantsEvent(['/approved', '/other'])) }).not.toThrow()
  })

  it('rejects read-grant lists with duplicates or relative directories', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('session/event', {} as Session, grantsEvent(['/approved', '/approved'])) })
      .toThrow(new InvariantError('@eddym06/traceagent-sandbox-policy', 'sandbox/read-grants carries duplicate directories'))
    expect(() => { ctx.emit('session/event', {} as Session, grantsEvent(['relative/dir'])) })
      .toThrow(new InvariantError('@eddym06/traceagent-sandbox-policy', 'sandbox/read-grants carries relative directory "relative/dir"'))
  })

  it('ignores unrelated event streams', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('session/event', {} as Session, {
      type: 'turn/start', seq: 0, time: 0, data: {},
    } as SessionEvent) }).not.toThrow()
    expect(() => { ctx.emit('tools/change') }).not.toThrow()
  })

  it('rejects and attributes an unknown durable sandbox mode', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('session/event', {} as Session, modeEvent('host-root')) })
      .toThrow(new InvariantError('@eddym06/traceagent-sandbox-policy', 'sandbox/mode carries unknown mode "host-root"'))
  })

  it('rejects an unknown mode already present on late registration', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.sessions.create().append('sandbox/mode', { mode: 'host-root' as never })
    await ctx.plugin(InvariantRegistry, { enabled: true })

    await expect(ctx.plugin(SandboxPolicyInvariant).then(() => undefined)).rejects.toMatchObject({
      code: 'INVARIANT',
      packageName: '@eddym06/traceagent-sandbox-policy',
    })
  })
})
