/** A real agent loop, shell, job runtime, approval service, and vault around a scripted model and user. */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@eddym06/traceagent-agent-loop-testkit'
import { LocalBashExecutor } from '@eddym06/traceagent-bash-local'
import EnvyClockService from '@eddym06/traceagent-envyclock'
import type { EnvyClockAnswer, EnvyClockRequestEvent } from '@eddym06/traceagent-envyclock'
import LocalJobRegistry from '@eddym06/traceagent-jobs-local'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId } from '@eddym06/traceagent-session'
import * as ShellEnv from '@eddym06/traceagent-shell-env'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import * as ToolBash from '@eddym06/traceagent-tool-bash'
import * as ToolJobs from '@eddym06/traceagent-tool-jobs'
import ApprovalService from '@eddym06/traceagent-user-approval'
import type { ApprovalRequestEvent } from '@eddym06/traceagent-user-approval/types'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as ToolEnvyClock from '../src/index.ts'

/** The scripted user: how forms and approval questions are answered, and what was asked. */
export interface ScriptedUser {
  form: (request: EnvyClockRequestEvent) => EnvyClockAnswer | Promise<EnvyClockAnswer>
  approve: (request: ApprovalRequestEvent) => 'allowed-once' | 'rejected'
  readonly forms: EnvyClockRequestEvent[]
  readonly approvals: ApprovalRequestEvent[]
}

/** One mounted harness and its teardown. */
export interface Harness {
  readonly ctx: Context
  readonly agent: Agent
  readonly adapter: MockAdapter
  readonly user: ScriptedUser
  readonly home: string
  readonly workspace: string
  /** Send one prompt and wait until its turn, the answers to its forms, and the turns they open are over. */
  say(text: string): Promise<void>
  /** Wait for the same without sending anything. */
  settled(): Promise<void>
  /** Text of every notice this plugin gave the agent. */
  notices(): string[]
  /** Text of the newest result of one tool. */
  result(tool: string): string
  dispose(): Promise<void>
}

/** Answer every field of a form with values by name. */
export function typing(
  values: Record<string, string>, commands: 'ask' | 'allow' = 'ask',
): (request: EnvyClockRequestEvent) => EnvyClockAnswer {
  return request => ({
    kind: 'submitted',
    commands,
    values: request.items.map(item => ({ name: item.name, value: values[item.name] ?? '' })),
  })
}

interface MountOptions {
  approval?: boolean
  /** Whether a form is answered while the turn that asked still runs, instead of after it. */
  quick?: boolean
}

export async function mountHarness(
  responses: ConstructorParameters<typeof MockAdapter>[0],
  config: ToolEnvyClock.Config = {},
  { approval = true, quick = false }: MountOptions = {},
): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), 'ta-envyclock-'))
  const home = join(root, 'home')
  const workspace = mkdtempSync(join(root, 'workspace-'))
  const ctx = new Context()
  const user: ScriptedUser = { form: () => ({ kind: 'declined' }), approve: () => 'allowed-once', forms: [], approvals: [] }
  await mountAgentLoopTestDependencies(ctx)
  if (approval) await ctx.plugin(ApprovalService, { policy: 'ask' })
  await ctx.plugin(LocalJobRegistry)
  await ctx.plugin(ToolJobs)
  await ctx.plugin(LocalSubprocessRuntime)
  ;(ctx.subprocess as LocalSubprocessRuntime).internals = { spillDir: root }
  await ctx.plugin(ShellEnv)
  await ctx.plugin(LocalBashExecutor, { timeoutMs: 10_000, graceMs: 200 })
  await ctx.plugin(ToolBash)
  await ctx.plugin(EnvyClockService, { taHome: home })
  await ctx.plugin(ToolEnvyClock, config)
  ctx.on('envyclock/request', async (request) => {
    user.forms.push(request)
    if (!quick) await agent.whenIdle()
    return await user.form(request)
  })
  ctx.on('approval/request', (request) => {
    user.approvals.push(request)
    return Promise.resolve(user.approve(request))
  })
  const loop = await mountAgentLoopTestHarness(ctx)
  // After each form the model has nothing left to do and ends its turn; the answer opens the next one.
  const adapter = new MockAdapter(responses.flatMap(response =>
    !quick && Array.isArray(response) && JSON.stringify(response).includes('"envyclock_request"') ? [response, textResponse('waiting for you')] : [response]))
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await loop.create(SessionId('envyclock'), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  const settled = async (): Promise<void> => {
    do {
      await agent.whenIdle()
      await new Promise(resolve => setImmediate(resolve))
    } while (ctx.envyclock.waiting(agent) || agent.status !== 'idle')
  }
  return {
    ctx, agent, adapter, user, home, workspace,
    async say(text) {
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await settled()
    },
    settled,
    result(tool) {
      const events = agent.session.snapshotEvents()
      const call = events.findLast(event => event.type === 'tool/call' && event.data.name === tool)
      const id = call?.type === 'tool/call' ? call.data.callId : undefined
      const found = events.findLast(event => event.type === 'tool/result' && JSON.stringify(event.data.message).includes(JSON.stringify(id)))
      if (found?.type !== 'tool/result') throw new Error(`no result of ${tool}`)
      return found.data.message.content.flatMap(block =>
        block.content.flatMap(part => part.type === 'text' ? [part.text] : [])).join('\n')
    },
    notices() {
      return agent.session.snapshotEvents().flatMap(event =>
        event.type === 'user/message' && event.data.source.kind === 'plugin' && event.data.source.plugin === 'tool-envyclock'
          ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
          : [])
    },
    async dispose() {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    },
  }
}
