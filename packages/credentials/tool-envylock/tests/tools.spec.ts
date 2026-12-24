import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentEvents } from '@eddym06/traceagent-agent'
import { createUserMessage, ToolCallId } from '@eddym06/traceagent-llm'
import { textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountHarness, typing } from './harness.ts'
import type { Harness } from './harness.ts'

const SECRET = 'fake-value-0123'
const open: Harness[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const harness of open.splice(0)) await harness.dispose()
})

/** Run the given calls in one turn, with a user who stores {@link SECRET} under every asked name. */
async function run(
  calls: readonly (readonly [tool: string, args: Record<string, unknown>])[],
  prepare: (harness: Harness) => void = () => {},
): Promise<Harness> {
  const harness = await mountHarness([
    ...calls.map(([tool, args], index) => toolCallResponse(`c${String(index)}`, tool, args)), textResponse('done'), textResponse('noted'),
  ])
  open.push(harness)
  harness.user.form = request => typing(Object.fromEntries(request.items.map(item => [item.name, SECRET])))(request)
  prepare(harness)
  await harness.say('go')
  return harness
}

function form(...names: string[]): readonly [string, Record<string, unknown>] {
  return ['envylock_request', { reason: 'I need it to test.', values: names.map(name => ({ name, label: 'Key', purpose: 'Opens the service.' })) }]
}

describe('envylock_request', () => {
  it('lets the agent go on and wakes it with what was saved and what was left empty', async () => {
    const harness = await run([form('A_KEY', 'B_KEY')], (h) => { h.user.form = typing({ A_KEY: SECRET }) })
    expect(harness.result('envylock_request')).toMatch(/^The user now has a form for A_KEY, B_KEY\. Go on/)
    expect(harness.notices()).toEqual([
      'The user saved A_KEY in EnvyLock. Use it with envylock_run or envylock_http, and go on with the work that needed it.\nLeft empty by the user: B_KEY.',
    ])
    expect(harness.agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(2)
  })

  it('tells an agent that is still working in its next step, without another turn', async () => {
    const harness = await mountHarness([
      toolCallResponse('c1', ...form('A_KEY')), toolCallResponse('c2', 'bash', { command: 'sleep 0.3', description: 'Work on' }), textResponse('done'),
    ], {}, { quick: true })
    open.push(harness)
    harness.user.form = typing({ A_KEY: SECRET })
    await harness.say('go')
    expect(harness.notices()).toHaveLength(1)
    expect(harness.agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
  })

  it('tells the model to stop asking after a refusal', async () => {
    const harness = await run([form('A_KEY')], (h) => { h.user.form = () => ({ kind: 'declined' }) })
    expect(harness.notices()).toEqual([expect.stringContaining('declined to give A_KEY. Do not ask again')])
  })

  it('says when nothing was saved, and when the memory note failed', async () => {
    const nothing = await run([form('A_KEY')], (h) => { h.user.form = typing({}) })
    expect(nothing.notices()[0]).toMatch(/^The user submitted the form for A_KEY, and nothing was saved\./)
    const failed = await run([form('A_KEY')], (h) => {
      vi.spyOn(h.ctx.envylock, 'request').mockResolvedValue({
        names: ['A_KEY'], outcome: Promise.resolve({ kind: 'saved', saved: [], skipped: [], memoryProblem: 'the notebook is full' }),
      })
    })
    expect(failed.notices()[0]).toContain('could not be updated: the notebook is full')
  })

  it('wakes the agent when an answer was lost, and only leaves word when nobody had answered', async () => {
    const lost = await run([form('PIN')], (h) => { h.user.form = typing({ PIN: '1234' }) })
    expect(lost.notices()).toEqual([expect.stringMatching(
      /^The EnvyLock form for PIN failed: .*tell them what went wrong before you ask again\.$/,
    )])
    const broken = await run([form('A_KEY')], (h) => { h.user.form = () => Promise.reject(new Error('the window broke')) })
    expect(broken.notices()).toEqual([])
    await broken.say('and now?')
    expect(broken.notices()).toEqual([expect.stringContaining('failed: the window broke. Ask again')])
  })

  it('closes the form when the user sends a message, and tells the model in the same step', async () => {
    const harness = await mountHarness([toolCallResponse('c1', ...form('A_KEY')), textResponse('here it is')])
    open.push(harness)
    harness.user.form = () => new Promise(() => {})
    const say = (text: string): Promise<void> => {
      harness.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      return harness.agent.whenIdle()
    }
    await say('go')
    expect(harness.ctx.envylock.waiting(harness.agent)).toBe(true)
    await say('where do I find it?')
    expect(harness.ctx.envylock.waiting(harness.agent)).toBe(false)
    expect(harness.user.forms[0]?.signal?.aborted).toBe(true)
    expect(harness.notices()).toEqual([expect.stringContaining('sent a message instead of answering the EnvyLock form for A_KEY')])
    expect(await harness.ctx.envylock.listAll()).toEqual([])
    const last = JSON.stringify(harness.adapter.requests.at(-1))
    expect(last).toContain('where do I find it?')
    expect(last).toContain('nothing was saved')
    expect(harness.adapter.requests).toHaveLength(3)
  })

  it('tells a reopened session that its form is gone', async () => {
    const harness = await run([])
    harness.agent.session.append('envylock/form', { names: ['A_KEY'], open: true }, { ignorable: true })
    agentEvents(harness.ctx, harness.agent).emit('agent/created', {})
    await harness.say('hello again')
    expect(harness.notices()).toEqual([expect.stringContaining('form for A_KEY is gone because the session was closed')])
  })
})

describe('envylock_list', () => {
  it('describes each value and where it may go', async () => {
    const empty = await run([['envylock_list', {}]])
    expect(empty.result('envylock_list')).toBe('EnvyLock holds no values for this project.')
    const harness = await run([
      ['envylock_request', {
        reason: 'I need them to test.',
        values: [
          { name: 'A_KEY', label: 'First', purpose: 'One.', hosts: ['api.example.com'], scope: 'global' },
          { name: 'B_KEY', label: 'Second', purpose: 'Two.', optional: true },
        ],
      }],
      ['envylock_list', {}],
    ])
    const lines = harness.result('envylock_list').split('\n')
    expect(lines[0]).toMatch(/^- A_KEY \(global\): First\. One\. \[envylock_http may send it to api\.example\.com; /)
    expect(lines[0]).toMatch(/; the user is asked before a command uses it; updated \d{4}-\d\d-\d\d\]$/)
    expect(lines[1]).toContain('no hosts approved for envylock_http')
    const allowed = await run([form('A_KEY'), ['envylock_list', {}]], (h) => { h.user.form = typing({ A_KEY: SECRET }, 'allow') })
    expect(allowed.result('envylock_list')).toContain('commands may use it without asking')
  })

  it('needs an agent session', async () => {
    const harness = await run([])
    const result = await harness.ctx.tools.execute({
      callId: ToolCallId('c'), name: 'envylock_list', arguments: {}, signal: new AbortController().signal,
    })
    expect(result.isError && result.error.message).toContain('need an agent session')
  })
})

describe('what PTC mode puts in the system prompt', () => {
  it('holds no double braces, which the prompt would read as one of its variables', async () => {
    const { ctx } = await run([])
    const own = ctx.tools.schemas().filter(tool => tool.name.startsWith('envylock_'))
    expect(own).toHaveLength(7)
    expect(JSON.stringify(own)).not.toContain('{{')
  })
})

describe('envylock_run', () => {
  it('needs the names of the values, and values that exist', async () => {
    const none = await run([['envylock_run', { command: 'true', description: 'Nothing', values: [] }]])
    expect(none.result('envylock_run')).toContain('name the stored values')
    const missing = await run([['envylock_run', { command: 'true', description: 'Missing', values: ['NOPE'] }]])
    expect(missing.result('envylock_run')).toContain('no value named NOPE')
    expect(missing.user.approvals).toEqual([])
  })

  it('does not run the command when the user rejects it', async () => {
    const harness = await run([
      form('A_KEY'), ['envylock_run', { command: 'touch ran.txt', description: 'Leave a trace', values: ['A_KEY'] }],
    ], (h) => { h.user.approve = () => 'rejected' })
    expect(harness.result('envylock_run')).toContain('did not allow this use')
    const { existsSync } = await import('node:fs')
    expect(existsSync(`${harness.workspace}/ran.txt`)).toBe(false)
  })

  it('fails closed without anyone to approve it', async () => {
    const harness = await run([
      form('A_KEY'), ['envylock_run', { command: 'true', description: 'Nothing', values: ['A_KEY'] }],
    ], (h) => { vi.spyOn(h.ctx.approval, 'request').mockResolvedValue('unavailable') })
    expect(harness.result('envylock_run')).toContain('nobody answered')
    const without = await mountHarness([
      toolCallResponse('c1', ...form('A_KEY')),
      toolCallResponse('c2', 'envylock_run', { command: 'true', description: 'Nothing', values: ['A_KEY'] }), textResponse('done'),
    ], {}, { approval: false })
    open.push(without)
    without.user.form = typing({ A_KEY: SECRET })
    await without.say('go')
    expect(without.result('envylock_run')).toContain('nobody answered')
  })

  it('says so when the shell tool itself fails, and takes the variables back', async () => {
    const harness = await run([
      form('A_KEY'), ['envylock_run', { command: 'true', description: 'Bad folder', values: ['A_KEY'], workdir: '/nonexistent-folder' }],
      ['bash', { command: 'echo "[$A_KEY]"', description: 'Look for it' }],
    ])
    expect(harness.result('envylock_run')).not.toBe('')
    expect(harness.result('bash')).toContain('[]')
  })

  it('starts a server without a time limit', async () => {
    const harness = await run([
      form('A_KEY'), ['envylock_run', { command: 'echo up; sleep 30', description: 'Serve', values: ['A_KEY'], service: true }],
    ])
    expect(harness.result('envylock_run')).toContain('bash-1')
  })
})

describe('envylock_forget', () => {
  it('deletes a value once the user confirms', async () => {
    const harness = await run([form('A_KEY'), ['envylock_forget', { name: 'A_KEY' }]])
    expect(harness.result('envylock_forget')).toBe('Deleted A_KEY from EnvyLock.')
    expect(harness.user.approvals).toMatchObject([{ reason: 'EnvyLock: delete A_KEY', reasonCode: 'envylock.forget', reversible: false }])
    expect(await harness.ctx.envylock.listAll()).toEqual([])
  })

  it('keeps it when the user does not', async () => {
    const harness = await run([form('A_KEY'), ['envylock_forget', { name: 'A_KEY' }]], (h) => { h.user.approve = () => 'rejected' })
    expect(await harness.ctx.envylock.listAll()).toHaveLength(1)
  })
})
