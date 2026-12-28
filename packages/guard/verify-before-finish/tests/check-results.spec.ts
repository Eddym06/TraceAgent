import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId, type SessionEvent, type SessionHeader } from '@eddym06/traceagent-session'
import { defineTool } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import * as VerifyBeforeFinish from '@eddym06/traceagent-verify-before-finish'
import type { Config } from '@eddym06/traceagent-verify-before-finish'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * How the gate reads a check's result: exit codes, output that hides them, background jobs, browser pages, changes
 * made by subagents, and the review offer. Tools answer with scripted values shaped like the real ones.
 */

type Answer = { value: object; text?: string } | Error

interface Job { status: string; detail?: string }

const edit = (path = 'src/a.ts') => toolCallResponse(`e-${path}`, 'edit', { file_path: path })
let calls = 0
const shell = (command: string) => toolCallResponse(`s-${String(calls++)}`, 'bash', { command })
const exit = (exitCode: number, text = ''): Answer => ({ value: { kind: 'foreground', exitCode }, text })

interface Setup {
  config?: Config
  /** Answers of `bash`, in call order. */
  bash?: Answer[]
  /** Answers of every other tool, by name. */
  answers?: Record<string, Answer>
  jobs?: Record<string, Job>
}

async function boot({ config = {}, bash = [], answers = {}, jobs }: Setup): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  if (jobs !== undefined) {
    await ctx.plugin({
      name: 'test-jobs',
      apply(child: Context) {
        child.provide('jobs', { get: (id: string) => {
          const job = jobs[id]
          if (job === undefined) throw new Error(`unknown job ${id}`)
          return job
        } } as never)
      },
    })
  }
  await ctx.plugin(VerifyBeforeFinish, config)
  for (const name of ['edit', 'bash', 'run_tests', 'browser_observe', 'subagent_review']) {
    ctx.tools.register(defineTool({
      name,
      description: name,
      parameters: {},
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: (value as { text?: string }).text ?? 'ok' }],
      },
      execute() {
        const answer = name === 'bash' ? bash.shift() : answers[name]
        if (answer instanceof Error) return Promise.reject(answer)
        return Promise.resolve({ ...answer?.value, ...answer?.text === undefined ? {} : { text: answer.text } } as never)
      },
    }))
  }
  return ctx
}

function idle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', (event) => {
      if (event.agent === agent && event.status === 'idle') { dispose(); resolve() }
    })
  })
}

const message = (text: string, kind: 'user' | 'plugin' = 'user') => createUserMessage({
  content: [{ type: 'text', text }],
  source: kind === 'user' ? { kind } : { kind, plugin: 'jobs' },
})

function reminders(agent: Agent): { text: string; summary: string | undefined }[] {
  return agent.session.snapshotEvents()
    .filter((event): event is SessionEvent<'user/message'> => event.type === 'user/message')
    .flatMap(({ data }) => data.source.kind === 'plugin' && data.source.plugin === 'verify-before-finish'
      ? [{ text: data.content.map(block => block.type === 'text' ? block.text : '').join(''), summary: (data.source as { summary?: string }).summary }]
      : [])
}

/** Run one user turn of a scripted agent and return its reminders. */
async function turn(setup: Setup, script: ReturnType<typeof toolCallResponse>[]): Promise<ReturnType<typeof reminders>> {
  const ctx = await boot(setup)
  // The spare answers cover the steps a reminder adds.
  ctx.llm.registerAdapter(['mock'], new MockAdapter([...script, textResponse('done'), textResponse('ok'), textResponse('ok')]))
  const agent = await ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'mock' })
  agent.followup(message('go'))
  await idle(ctx, agent)
  return reminders(agent)
}

describe('a check that failed', () => {
  it('does not count as done, and names the check', async () => {
    const found = await turn({ bash: [exit(1)] }, [edit(), shell('cd app && npm test 2>&1')])
    expect(found).toHaveLength(1)
    expect(found[0]?.summary).toBe('1 failed check')
    expect(found[0]?.text).toContain('the last run of `npm test` failed. The work is not done while a check fails')
  })

  it('reads the exit code from the text of a shell that reports it there', async () => {
    const reports = { value: {}, text: 'boom\n[Command finished with exit code 2]' }
    expect((await turn({ bash: [reports] }, [edit(), shell('npm test')]))[0]?.summary).toBe('1 failed check')
  })

  it('is settled by a later pass of the same check, or of a wider run of it', async () => {
    expect(await turn({ bash: [exit(1), exit(0)] }, [edit(), shell('npm test | tail -5'), edit(), shell('npm test')])).toEqual([])
    expect(await turn({ bash: [exit(1), exit(0)] }, [edit(), shell('npx vitest run a.spec.ts'), shell('npx vitest run')])).toEqual([])
  })

  it('is not settled by a different check', async () => {
    const found = await turn({ bash: [exit(1), exit(0)], config: { hint: 'Use pnpm.' } }, [edit(), shell('npm test'), shell('npm run lint')])
    expect(found.map(item => item.summary)).toEqual(['1 failed check'])
    expect(found[0]?.text.endsWith('Use pnpm.')).toBe(true)
  })

  it('is reported together with a later change that no check covered', async () => {
    const found = await turn({ bash: [exit(1)] }, [edit(), shell('npm test'), edit('src/b.ts')])
    expect(found[0]?.text).toContain('No check has run since the change to src/b.ts.')
  })

  it('counts a command that timed out, and ignores one that was cancelled', async () => {
    const timedOut = { value: { kind: 'foreground', exitCode: null, timedOut: true } }
    expect((await turn({ bash: [timedOut] }, [edit(), shell('npm test')]))[0]?.summary).toBe('1 failed check')
    const aborted = { value: { kind: 'foreground', exitCode: null, aborted: true } }
    expect((await turn({ bash: [aborted] }, [edit(), shell('npm test')]))[0]?.summary).toBe('1 unverified change')
  })

  it('stays silent when no file changed', async () => {
    expect(await turn({ bash: [exit(1)] }, [shell('npm test')])).toEqual([])
  })

  it('is seen in the output when another program sets the exit code', async () => {
    for (const output of [
      '\u001B[31m Test Files  1 failed | 3 passed (4)\u001B[39m',
      'Tests:       2 failed, 5 passed, 7 total',
      '=== 1 failed, 2 passed in 0.1s ===',
      '# fail 1',
      '--- FAIL: TestX (0.00s)',
      'test result: FAILED. 1 passed; 1 failed',
      'a.ts(1,2): error TS2322: no',
      '✖ 3 problems (2 errors, 1 warning)',
      'npm error Lifecycle script failed',
    ]) {
      expect((await turn({ bash: [exit(0, output)] }, [edit(), shell('npm test | tail -20')]))[0]?.summary, output).toBe('1 failed check')
    }
    const clean = ' Test Files  4 passed (4)\n# fail 0\n✖ 1 problem (0 errors, 1 warning)\n0 failed'
    expect(await turn({ bash: [exit(0, clean)] }, [edit(), shell('npm test | tail -20')])).toEqual([])
    // The exit code decides when nothing hides it.
    expect(await turn({ bash: [exit(0, '# fail 1')] }, [edit(), shell('npm test')])).toEqual([])
  })

  it('is read from the verdict of run_tests, by filter', async () => {
    const runTests = (args: object) => toolCallResponse(`r-${String(calls++)}`, 'run_tests', args)
    const failed = await turn({ answers: { run_tests: { value: { passed: false } } } }, [edit(), runTests({ filter: 'a.spec.ts' })])
    expect(failed[0]?.text).toContain('`run_tests a.spec.ts` failed')
    expect(await turn({ answers: { run_tests: { value: { passed: true } } } }, [edit(), runTests({})])).toEqual([])
  })

  it('names a whole command when only it matches a configured pattern', async () => {
    const found = await turn({ bash: [exit(1)], config: { verificationPatterns: ['^cd x && go$'] } }, [edit(), shell('cd x && go')])
    expect(found[0]?.text).toContain('`cd x && go` failed')
  })
})

describe('a check in the background', () => {
  const started = (jobId: string, extra = {}): Answer => ({ value: { kind: 'background', jobId, ...extra } })

  it('decides when it ends: silent while it runs, then by its exit code', async () => {
    const jobs: Record<string, Job> = { j1: { status: 'running' } }
    const ctx = await boot({ jobs, bash: [started('j1')] })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([
      edit(), shell('npm test'), textResponse('running'), textResponse('all good'), textResponse('it failed'),
    ]))
    const agent = await ctx.agentLoop.create(SessionId('lead'), { provider: 'mock', model: 'mock' })
    agent.followup(message('go'))
    await idle(ctx, agent)
    expect(reminders(agent)).toEqual([])

    jobs.j1 = { status: 'completed', detail: 'exit code: 1' }
    agent.followup(message('job j1 finished', 'plugin'))
    await idle(ctx, agent)
    expect(reminders(agent).map(item => item.summary)).toEqual(['1 failed check'])
  })

  it('covers the changes made before it started, not later ones', async () => {
    const jobs = { j1: { status: 'completed', detail: 'exit code: 0' } }
    expect(await turn({ jobs, bash: [started('j1')] }, [edit(), shell('npm test')])).toEqual([])
    const found = await turn({ jobs, bash: [started('j1')] }, [edit(), shell('npm test'), edit('src/b.ts')])
    expect(found.map(item => item.summary)).toEqual(['2 unverified changes'])
  })

  it('does not count when it was killed, is unknown, is a service, or has no job registry', async () => {
    const unverified = ['1 unverified change']
    const summaries = async (setup: Setup) => (await turn(setup, [edit(), shell('npm test')])).map(item => item.summary)
    expect(await summaries({ jobs: { j1: { status: 'killed' } }, bash: [started('j1')] })).toEqual(unverified)
    expect(await summaries({ jobs: {}, bash: [started('j1')] })).toEqual(unverified)
    expect(await summaries({ jobs: {}, bash: [started('j1', { service: true })] })).toEqual(unverified)
    expect(await summaries({ bash: [started('j1')] })).toEqual(unverified)
  })

  it('fails when the job ended without an exit code', async () => {
    const found = await turn({ jobs: { j1: { status: 'completed' } }, bash: [started('j1')] }, [edit(), shell('npm test')])
    expect(found.map(item => item.summary)).toEqual(['1 failed check'])
  })
})

describe('looking at a page', () => {
  const look = () => toolCallResponse(`b-${String(calls++)}`, 'browser_observe', {})
  const page = (text: string): Setup => ({ answers: { browser_observe: { value: {}, text } } })

  it('verifies what a browser shows when the page is the project\'s own', async () => {
    for (const url of ['http://localhost:5173/', 'http://127.0.0.1:3000/a', 'file:///C:/web/index.html']) {
      expect(await turn(page(`Title: App\nURL: ${url}\n`), [edit('index.html'), edit('src/App.tsx'), look()]), url).toEqual([])
    }
  })

  it('leaves other files unverified', async () => {
    const found = await turn(page('Title: App\nURL: http://localhost:5173/\n'), [edit('style.css'), edit('server.py'), look()])
    expect(found[0]?.text).toContain('you changed server.py this turn')
  })

  it('does not count another site, an error answer, or a view with no address', async () => {
    for (const text of ['Title: Docs\nURL: https://developer.mozilla.org/\n', 'HTTP 500\nTitle: x\nURL: http://localhost:3000/\n', 'nothing']) {
      expect((await turn(page(text), [edit('index.html'), look()])).map(item => item.summary), text).toEqual(['1 unverified change'])
    }
  })

  it('means nothing when no file changed', async () => {
    expect(await turn(page('URL: http://localhost:3000/'), [look()])).toEqual([])
  })
})

describe('changes made by a subagent', () => {
  /** Run a child's script, then one lead turn that starts from a notice. */
  async function delegate(setup: Setup, child: ReturnType<typeof toolCallResponse>[], lead: ReturnType<typeof toolCallResponse>[], meta: Partial<SessionHeader> = { origin: 'subagent', parentSession: SessionId('lead') }): Promise<Agent> {
    const ctx = await boot(setup)
    ctx.llm.registerAdapter(['child'], new MockAdapter([...child, textResponse('report'), textResponse('ok'), textResponse('ok')]))
    ctx.llm.registerAdapter(['lead'], new MockAdapter([...lead, textResponse('done'), textResponse('ok'), textResponse('ok')]))
    const parent = await ctx.agentLoop.create(SessionId('lead'), { provider: 'lead', model: 'mock' })
    const handle = await ctx.agentLoop.createAgent(ctx, { sessionId: SessionId('child'), meta, agentOptions: { provider: 'child', model: 'mock' } })
    handle.agent.followup(message('do it'))
    await idle(ctx, handle.agent)
    parent.followup(message('child finished', 'plugin'))
    await idle(ctx, parent)
    return parent
  }

  it('are the lead\'s to verify, even when the child checked them', async () => {
    const found = reminders(await delegate({ bash: [exit(0)] }, [edit(), shell('npm test')], []))
    expect(found).toHaveLength(1)
    expect(found[0]?.text).toContain('you or your subagents changed src/a.ts this turn and you have not run a check yourself since')
    expect(reminders(await delegate({ bash: [exit(0), exit(0)] }, [edit(), shell('npm test')], [shell('npm test')]))).toEqual([])
  })

  it('are not needed to see a page: a child\'s look covers what the lead changed before it', async () => {
    const page = (url: string): Setup => ({ answers: { browser_observe: { value: {}, text: `Title: App\nURL: ${url}\n` } } })
    const child = async (setup: Setup, files: string[]): Promise<string[]> => {
      const ctx = await boot(setup)
      ctx.llm.registerAdapter(['child'], new MockAdapter([toolCallResponse('look', 'browser_observe', {}), textResponse('it works')]))
      ctx.llm.registerAdapter(['lead'], new MockAdapter([...files.map(file => edit(file)), textResponse('done'), textResponse('ok'), textResponse('ok')]))
      const parent = await ctx.agentLoop.create(SessionId('lead'), { provider: 'lead', model: 'mock' })
      const { agent } = await ctx.agentLoop.createAgent(ctx, {
        sessionId: SessionId('child'), meta: { origin: 'subagent', parentSession: SessionId('lead') }, agentOptions: { provider: 'child', model: 'mock' },
      })
      // The lead waits for its subagent before it finishes.
      ctx.on('agent/turn-stopping', async () => { if (agent.session.snapshotEvents().every(event => event.type !== 'user/message')) { agent.followup(message('look')); await idle(ctx, agent) } }, { prepend: true })
      parent.followup(message('do it'))
      await idle(ctx, parent)
      return reminders(parent).map(item => item.text)
    }
    expect(await child(page('http://localhost:3000/'), ['index.html'])).toEqual([])
    const [left] = await child(page('http://localhost:3000/'), ['index.html', 'server.py'])
    expect(left).toContain('you changed server.py this turn')
    expect(await child(page('https://example.com/'), ['index.html'])).toHaveLength(1)
  })

  it('bring along the checks the child left failing', async () => {
    const found = reminders(await delegate({ bash: [exit(1)] }, [edit(), shell('npm test')], []))
    expect(found[0]?.text).toContain('you or your subagents changed files this turn, and the last run of `npm test` failed. No check has run since the change to src/a.ts.')
  })

  it('do not reach a lead that is gone, or one the child does not belong to', async () => {
    const orphan = { origin: 'subagent', parentSession: SessionId('gone') } as const
    expect(reminders(await delegate({}, [edit()], [], orphan))).toEqual([])
    expect(reminders(await delegate({}, [edit()], [], {}))).toEqual([])
    expect(reminders(await delegate({}, [shell('ls')], []))).toEqual([])
  })

  it('never offer the child a review', async () => {
    const setup = { bash: [exit(0), exit(0)], config: { reviewAfterFiles: 1 } }
    const lead = await delegate(setup, [edit(), shell('npm test')], [shell('npm test')])
    expect(reminders(lead).map(item => item.summary)).toEqual(['1 unreviewed change'])
    expect(reminders(lead)[0]?.text).toContain('Review suggestion: you or your subagents changed 1 file this turn')
  })
})

describe('the review offer', () => {
  const config = { reviewAfterFiles: 2 }

  it('comes once, after the checks are settled', async () => {
    const found = await turn({ config, bash: [exit(0)] }, [edit('a.ts'), edit('b.ts'), shell('npm test')])
    expect(found.map(item => item.summary)).toEqual(['2 unreviewed changes'])
    expect(found[0]?.text).toContain('start subagent_review now')
  })

  it('does not come for a smaller change, after a review, or without the tool', async () => {
    expect(await turn({ config, bash: [exit(0)] }, [edit('a.ts'), shell('npm test')])).toEqual([])
    const review = toolCallResponse('v', 'subagent_review', {})
    expect(await turn({ config, bash: [exit(0)] }, [edit('a.ts'), edit('b.ts'), shell('npm test'), review])).toEqual([])
    const missing = { reviewAfterFiles: 2, reviewTool: 'absent' }
    expect(await turn({ config: missing, bash: [exit(0)] }, [edit('a.ts'), edit('b.ts'), shell('npm test')])).toEqual([])
  })

  it('still comes when the reviewer could not start', async () => {
    const setup = { config, bash: [exit(0)], answers: { subagent_review: new Error('no provider') } }
    const review = toolCallResponse('v', 'subagent_review', {})
    expect(await turn(setup, [edit('a.ts'), edit('b.ts'), shell('npm test'), review])).toHaveLength(1)
  })

  it('rejects a count that is not a whole number', async () => {
    await expect(boot({ config: { reviewAfterFiles: -1 } })).rejects.toThrow('invalid reviewAfterFiles -1')
  })
})
