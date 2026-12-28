import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId, type SessionEvent } from '@eddym06/traceagent-session'
import { defineContentToolFixture } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import * as VerifyBeforeFinish from '@eddym06/traceagent-verify-before-finish'
import type { Config } from '@eddym06/traceagent-verify-before-finish'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * Behavior suite for the verify-before-finish gate: which calls count as a
 * change, which as a verification, when the one reminder fires and when it must
 * stay silent, and fail-loud config validation. Every case runs through a real
 * agent loop against a scripted mock adapter (no network).
 */

/** Tool names the harness registers, with the error message of the ones that fail when called. */
interface HarnessOptions {
  config?: Config
  failing?: Record<string, string>
}

const TOOL_NAMES = ['write', 'edit', 'multi_file_edit', 'ast_replace', 'codemod', 'move_file', 'copy_file', 'run_tests', 'bash', 'pwsh', 'read', 'probe']

/** Boot the core spine and the gate with the file and shell tools the gate watches. */
async function harness({ config = {}, failing = {} }: HarnessOptions = {}): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(VerifyBeforeFinish, config)
  for (const name of TOOL_NAMES) {
    ctx.tools.register(defineContentToolFixture({
      name,
      description: name,
      parameters: {},
      async execute() {
        if (name in failing) throw new Error(failing[name])
        return [{ type: 'text', text: 'ok' }]
      },
    }))
  }
  return ctx
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status: st }) => { if (s === agent && st === 'idle') { d(); resolve() } }) })
}

/** The reminders the gate injected into the agent's log, as text plus source. */
function reminders(agent: Agent): { text: string; source: unknown }[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'plugin')
    .map(e => ({
      text: e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'),
      source: e.data.source,
    }))
}

const user = (text: string) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })

type Scripted = ReturnType<typeof toolCallResponse>

/** Run one scripted turn and return the agent and how many model requests it took. */
async function run(ctx: Context, script: Scripted[]): Promise<{ agent: Agent; requests: number }> {
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(SessionId('a1'), { provider: 'mock', model: 'mock' })
  agent.followup(user('go'))
  await waitForIdle(ctx, agent)
  return { agent, requests: adapter.requests.length }
}

const edit = (id: string, path = 'src/a.ts') => toolCallResponse(id, 'edit', { file_path: path })
const shell = (id: string, command: string, tool = 'bash') => toolCallResponse(id, tool, { command })

describe('when the gate reminds', () => {
  it('steers one more step when files changed and no check ran', async () => {
    const ctx = await harness()
    const { agent, requests } = await run(ctx, [edit('c1'), textResponse('done'), textResponse('verified nothing')])

    expect(requests).toBe(3)
    const found = reminders(agent)
    expect(found).toHaveLength(1)
    expect(found[0]!.text).toContain('Verification reminder: you changed src/a.ts this turn')
    expect(found[0]!.text).toContain('say so in your answer')
    expect(found[0]!.source).toEqual({
      kind: 'plugin',
      plugin: 'verify-before-finish',
      form: 'notice',
      summary: '1 unverified change',
    })
  })

  it('reminds only once per turn even when the model still finishes without a check', async () => {
    const ctx = await harness()
    const { agent, requests } = await run(ctx, [edit('c1'), textResponse('done'), textResponse('still no check')])

    expect(requests).toBe(3)
    expect(reminders(agent)).toHaveLength(1)
  })

  it('honours maxReminders above one', async () => {
    const ctx = await harness({ config: { maxReminders: 2 } })
    const { agent, requests } = await run(ctx, [edit('c1'), textResponse('a'), textResponse('b'), textResponse('c')])

    expect(requests).toBe(4)
    expect(reminders(agent)).toHaveLength(2)
  })

  it('reminds when the only command run since the change is not a check', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [edit('c1'), shell('c2', 'ls -la'), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)).toHaveLength(1)
  })

  it('reminds when the check ran before the last change, not after it', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [
      edit('c1'),
      shell('c2', 'npm test'),
      edit('c3', 'src/b.ts'),
      textResponse('done'),
      textResponse('ok'),
    ])

    const found = reminders(agent)
    expect(found).toHaveLength(1)
    expect(found[0]!.text).toContain('you changed src/b.ts this turn')
    expect(found[0]!.source).toMatchObject({ summary: '1 unverified change' })
  })

  it('names the first paths and counts the rest', async () => {
    const ctx = await harness({ config: { maxListedPaths: 2 } })
    const { agent } = await run(ctx, [
      edit('c1', 'a.ts'),
      edit('c2', 'b.ts'),
      edit('c3', 'c.ts'),
      textResponse('done'),
      textResponse('ok'),
    ])

    expect(reminders(agent)[0]!.text).toContain('you changed a.ts, b.ts and 1 more this turn')
  })

  it('appends the deployment hint', async () => {
    const ctx = await harness({ config: { hint: '  Checks here: pnpm run typecheck.  ' } })
    const { agent } = await run(ctx, [edit('c1'), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)[0]!.text.endsWith('hidden once more work follows it. Checks here: pnpm run typecheck.')).toBe(true)
  })

  it('treats a move or copy as a change at its destination', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [
      toolCallResponse('c1', 'move_file', { from: 'src/old.ts', to: 'src/new.ts' }),
      toolCallResponse('c2', 'copy_file', { from: 'src/new.ts', to: 'src/copy.ts' }),
      textResponse('done'),
      textResponse('ok'),
    ])

    expect(reminders(agent)[0]!.text).toContain('you changed src/new.ts, src/copy.ts this turn')
  })

  it('reads the paths of multi_file_edit, ast_replace and a call that names none', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [
      toolCallResponse('c1', 'multi_file_edit', { edits: [{ file_path: 'x.ts' }, { old_string: 'no path' }, 'junk'] }),
      toolCallResponse('c2', 'ast_replace', { paths: ['src', 7] }),
      toolCallResponse('c3', 'write', {}),
      textResponse('done'),
      textResponse('ok'),
    ])

    expect(reminders(agent)[0]!.text).toContain('you changed x.ts, src, (unknown path) this turn')
  })

})

describe('when the gate stays silent', () => {
  it('does nothing for a turn that changed no file', async () => {
    const ctx = await harness()
    const { agent, requests } = await run(ctx, [toolCallResponse('c1', 'read', { file_path: 'a.ts' }), textResponse('done')])

    expect(requests).toBe(2)
    expect(reminders(agent)).toHaveLength(0)
  })

  it('does nothing when a check ran after the change', async () => {
    const ctx = await harness()
    const { agent, requests } = await run(ctx, [edit('c1'), shell('c2', 'pnpm run typecheck'), textResponse('done')])

    expect(requests).toBe(3)
    expect(reminders(agent)).toHaveLength(0)
  })

  it('counts a check on a configured shell tool', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [edit('c1'), shell('c2', 'node --test', 'pwsh'), textResponse('done')])

    expect(reminders(agent)).toHaveLength(0)
  })

  it('asks for a fix, not for a check, when the check ran and failed', async () => {
    const ctx = await harness({ failing: { bash: 'tests failed\n[exit code: 1]' } })
    const { agent } = await run(ctx, [edit('c1'), shell('c2', 'npm test'), textResponse('done'), textResponse('ok')])

    expect(reminders(agent).map(item => item.source)).toMatchObject([{ summary: '1 failed check' }])
  })

  it('does not count a check call that did not run', async () => {
    // No exit-code marker, like a call the approval policy declined.
    const ctx = await harness({ failing: { bash: 'denied by policy' } })
    const { agent } = await run(ctx, [edit('c1'), shell('c2', 'npm test'), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)).toHaveLength(1)
  })

  it('counts a run_tests call that gives no verdict', async () => {
    const ctx = await harness()
    const { agent, requests } = await run(ctx, [edit('c1'), toolCallResponse('c2', 'run_tests', {}), textResponse('done')])

    expect(requests).toBe(3)
    expect(reminders(agent)).toHaveLength(0)
  })

  it('does not count a run_tests call that returned an error', async () => {
    const ctx = await harness({ failing: { run_tests: 'no supported test framework' } })
    const { agent } = await run(ctx, [edit('c1'), toolCallResponse('c2', 'run_tests', {}), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)).toHaveLength(1)
  })

  it('ignores prose documents by default', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [edit('c1', 'README.md'), edit('c2', 'docs/guide.TXT'), textResponse('done')])

    expect(reminders(agent)).toHaveLength(0)
  })

  it('ignores a failed change', async () => {
    const ctx = await harness({ failing: { edit: 'edit failed' } })
    const { agent } = await run(ctx, [edit('c1'), textResponse('could not edit')])

    expect(reminders(agent)).toHaveLength(0)
  })

  it('ignores a preview', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [
      toolCallResponse('c1', 'multi_file_edit', { edits: [{ file_path: 'a.ts' }], preview: true }),
      toolCallResponse('c2', 'codemod', { steps: [], paths: ['src'] }),
      textResponse('done'),
    ])

    expect(reminders(agent)).toHaveLength(0)
  })

  it('counts a codemod that applies its preview', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [
      toolCallResponse('c1', 'codemod', { steps: [], paths: ['src'], apply: 'id' }),
      textResponse('done'),
      textResponse('ok'),
    ])

    expect(reminders(agent)).toHaveLength(1)
  })

  it('ignores calls to tools it does not watch', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [toolCallResponse('c1', 'probe', { command: 'npm test' }), textResponse('done')])

    expect(reminders(agent)).toHaveLength(0)
  })

  it('ignores a shell call with no command', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [edit('c1'), toolCallResponse('c2', 'bash', {}), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)).toHaveLength(1)
  })

  it('ignores calls that no agent made', async () => {
    const ctx = await harness()
    const result = await ctx.tools.execute({
      callId: 'direct' as never,
      name: 'edit',
      arguments: { file_path: 'a.ts' },
      signal: new AbortController().signal,
    })

    expect(result.isError).toBe(false)
  })
})

describe('turn boundaries', () => {
  it('forgets earlier changes when a new user message starts a turn', async () => {
    const ctx = await harness()
    const adapter = new MockAdapter([edit('c1'), textResponse('done'), textResponse('ok'), textResponse('second turn, no change')])
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = await ctx.agentLoop.create(SessionId('a1'), { provider: 'mock', model: 'mock' })
    agent.followup(user('first'))
    await waitForIdle(ctx, agent)
    expect(reminders(agent)).toHaveLength(1)

    agent.followup(user('second'))
    await waitForIdle(ctx, agent)

    expect(reminders(agent)).toHaveLength(1)
    expect(adapter.requests).toHaveLength(4)
  })

  it('keeps counting across a step that carries no user message', async () => {
    const ctx = await harness()
    const { agent } = await run(ctx, [edit('c1'), toolCallResponse('c2', 'read', {}), textResponse('done'), textResponse('ok')])

    expect(reminders(agent)).toHaveLength(1)
  })
})

describe('custom configuration', () => {
  it('watches the tools and patterns it is given', async () => {
    const ctx = await harness({
      config: {
        mutatingTools: ['probe'],
        shellTools: ['read'],
        verificationTools: [],
        verificationPatterns: ['^verify-it$'],
        ignoredPaths: ['^generated/'],
      },
    })
    const { agent } = await run(ctx, [
      toolCallResponse('c1', 'probe', { file_path: 'generated/x.ts' }),
      toolCallResponse('c2', 'probe', { file_path: 'src/y.ts' }),
      toolCallResponse('c3', 'read', { command: 'VERIFY-IT' }),
      textResponse('done'),
    ])

    expect(reminders(agent)).toHaveLength(0)
  })
})

describe('config validation fails loud', () => {
  async function spine(): Promise<Context> {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    return ctx
  }

  it('rejects an empty mutatingTools list', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { mutatingTools: [] })).rejects.toThrow(/`mutatingTools` must not be empty/)
  })

  it('rejects an empty shellTools list', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { shellTools: [] })).rejects.toThrow(/`shellTools` must not be empty/)
  })

  it('rejects an invalid verification pattern and names it', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { verificationPatterns: ['('] })).rejects.toThrow(/invalid verificationPatterns pattern "\("/)
  })

  it('rejects an invalid ignored-path pattern', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { ignoredPaths: ['['] })).rejects.toThrow(/invalid ignoredPaths pattern/)
  })

  it('rejects maxReminders below 1', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { maxReminders: 0 })).rejects.toThrow(/invalid maxReminders 0/)
  })

  it('rejects a non-integer maxListedPaths', async () => {
    await expect((await spine()).plugin(VerifyBeforeFinish, { maxListedPaths: 1.5 })).rejects.toThrow(/invalid maxListedPaths 1.5/)
  })
})
