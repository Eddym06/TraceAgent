import { Context } from '@eddym06/cordis'
import AgentRegistry from '@eddym06/traceagent-agent'
import type { Agent } from '@eddym06/traceagent-agent'
import type { JobOutcome } from '@eddym06/traceagent-jobs'
import LocalJobRegistry from '@eddym06/traceagent-jobs-local'
import SessionStore from '@eddym06/traceagent-session'
import { unsupportedInbox } from '@eddym06/traceagent-agent-loop-testkit'
import { describe, expect, it } from 'vitest'
import { createSessionTestRemote } from './test-remote.ts'

function producer(chunks: string[]) {
  let settle!: (outcome: JobOutcome) => void
  const cancels: (string | undefined)[] = []
  const spec = {
    kind: 'bash' as const,
    label: 'pnpm test',
    run: () => ({
      cancel: (reason?: string) => { cancels.push(reason) },
      done: new Promise<JobOutcome>((resolve) => { settle = resolve }),
      readOutput: () => chunks.splice(0).join(''),
    }),
  }
  return { spec, cancels, settle: (outcome: JobOutcome) => { settle(outcome) } }
}

async function harness(withJobs = true) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  if (withJobs) {
    await ctx.plugin(LocalJobRegistry)
    ctx.jobs.attachController('job-output-test')
  }
  const session = ctx.sessions.create()
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    inbox: unsupportedInbox(),
    status: 'idle',
    ctx,
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => {},
    cancel: () => {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  ctx.agents.register(agent)
  const remote = createSessionTestRemote(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/default' })
  return { ctx, agent, remote, sessionId: session.id }
}

describe('session jobOutput and jobKill remotes', () => {
  it('reads everything a job printed without taking it from the model', async () => {
    const { ctx, agent, remote, sessionId } = await harness()
    const p = producer(['one ', 'two '])
    const jobId = ctx.jobs.start({ ...p.spec, owner: agent })
    const first = await remote.jobOutput({ sessionId, jobId })
    expect(first).toMatchObject({
      ok: true,
      value: { text: 'one two ', omitted: 0, job: { id: jobId, label: 'pnpm test', status: 'running' } },
    })
    // The viewer pulled the text out of the producer; the model still reads all of it.
    expect(ctx.jobs.read(jobId, agent).text).toBe('one two ')
  })

  it('applies the text filters to the whole output, so a value cut between two chunks is hidden', async () => {
    const { ctx, agent, remote, sessionId } = await harness()
    ctx.sessions.filterText(text => text.replaceAll('fake-value', '***'))
    const chunks = ['key fake-']
    const jobId = ctx.jobs.start({ ...producer(chunks).spec, owner: agent })
    await expect(remote.jobOutput({ sessionId, jobId })).resolves.toMatchObject({ value: { text: 'key fake-' } })
    chunks.push('value end')
    await expect(remote.jobOutput({ sessionId, jobId })).resolves.toMatchObject({ value: { text: 'key *** end' } })
  })

  it('stops a live job once, and reports an already finished one', async () => {
    const { ctx, agent, remote, sessionId } = await harness()
    const p = producer([])
    const jobId = ctx.jobs.start({ ...p.spec, owner: agent })
    await expect(remote.jobKill({ sessionId, jobId })).resolves.toEqual({ ok: true, value: { outcome: 'requested' } })
    expect(p.cancels).toEqual(['stopped from the web UI'])
    p.settle({ status: 'killed' })
    await new Promise(resolve => setTimeout(resolve, 0))
    await expect(remote.jobKill({ sessionId, jobId })).resolves.toEqual({ ok: true, value: { outcome: 'already-finished' } })
  })

  it('refuses a job the Session does not own, or one that does not exist', async () => {
    const { ctx, remote, sessionId } = await harness()
    const unowned = ctx.jobs.start(producer([]).spec)
    await expect(remote.jobOutput({ sessionId, jobId: unowned })).resolves.toMatchObject({ ok: true })
    await expect(remote.jobOutput({ sessionId, jobId: 'bash-99' as never })).resolves.toMatchObject({
      ok: false, error: { code: 'session/job-unavailable', details: { sessionId, jobId: 'bash-99' } },
    })
    await expect(remote.jobKill({ sessionId, jobId: 'bash-99' as never })).resolves.toMatchObject({
      ok: false, error: { code: 'session/job-unavailable' },
    })
  })

  it('refuses when the deployment has no job registry or the Session has no live Agent', async () => {
    const without = await harness(false)
    await expect(without.remote.jobOutput({ sessionId: without.sessionId, jobId: 'bash-1' as never })).resolves.toMatchObject({
      ok: false, error: { code: 'session/job-unavailable' },
    })
    const { remote } = await harness()
    await expect(remote.jobKill({ sessionId: 'nobody' as never, jobId: 'bash-1' as never })).resolves.toMatchObject({
      ok: false, error: { code: 'session/job-unavailable' },
    })
  })
})
