import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import { SessionId, type SessionEvent } from '@eddym06/traceagent-session'
import { defineContentToolFixture } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import { mountAgentLoopTestDependencies } from '@eddym06/traceagent-agent-loop-testkit'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import * as VerifyBeforeFinish from '@eddym06/traceagent-verify-before-finish'
import type { Config } from '@eddym06/traceagent-verify-before-finish'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * The gate reminds only where the workspace can be checked: with a real filesystem and a real session folder, a
 * folder with no manifest ends quietly, and one with a check script or a manifest keeps the reminder. Syntax-only
 * commands count as a verification.
 */

const workspaces: string[] = []
afterEach(async () => {
  await Promise.all(workspaces.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function workspaceWith(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'verify-checks-'))
  workspaces.push(dir)
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}

async function runIn(workspace: string, config: Config, script: ReturnType<typeof toolCallResponse>[]): Promise<Agent> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(VerifyBeforeFinish, config)
  for (const name of ['edit', 'bash']) {
    ctx.tools.register(defineContentToolFixture({ name, description: name, parameters: {}, async execute() { return [{ type: 'text', text: 'ok' }] } }))
  }
  ctx.llm.registerAdapter(['mock'], new MockAdapter(script))
  const agent = await ctx.agentLoop.create(SessionId('checks'), { provider: 'mock', model: 'mock' }, { cwd: workspace })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await new Promise<void>((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status }) => { if (s === agent && status === 'idle') { d(); resolve() } }) })
  return agent
}

function reminders(agent: Agent): number {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'plugin').length
}

// A fresh script per run: the mock adapter consumes the array it is given.
const edited = () => [toolCallResponse('c1', 'edit', { file_path: 'tool.js' }), textResponse('done'), textResponse('ok')]

describe('reminding only where the project can be checked', () => {
  it('ends quietly in a folder with no manifest', async () => {
    const dir = await workspaceWith({ 'tool.js': 'x' })
    expect(reminders(await runIn(dir, {}, edited()))).toBe(0)
  })

  it('reminds in a folder with a check script in package.json', async () => {
    const dir = await workspaceWith({ 'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }) })
    expect(reminders(await runIn(dir, {}, edited()))).toBe(1)
  })

  it('treats a package.json with no check script, or only the npm init placeholder, as nothing to run', async () => {
    const bare = await workspaceWith({ 'package.json': JSON.stringify({ name: 'x', scripts: { start: 'node tool.js' } }) })
    expect(reminders(await runIn(bare, {}, edited()))).toBe(0)
    const scriptless = await workspaceWith({ 'package.json': '{"name":"x"}' })
    expect(reminders(await runIn(scriptless, {}, edited()))).toBe(0)
    const placeholder = await workspaceWith({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) })
    expect(reminders(await runIn(placeholder, {}, edited()))).toBe(0)
  })

  it('reminds when another marker is present, such as pyproject.toml or a Makefile', async () => {
    const py = await workspaceWith({ 'pyproject.toml': '[project]\nname = "x"\n' })
    expect(reminders(await runIn(py, {}, edited()))).toBe(1)
    const make = await workspaceWith({ Makefile: 'test:\n\ttrue\n' })
    expect(reminders(await runIn(make, {}, edited()))).toBe(1)
  })

  it('reminds when the manifest cannot be parsed, because it says nothing about checks', async () => {
    const dir = await workspaceWith({ 'package.json': '{ not json' })
    expect(reminders(await runIn(dir, {}, edited()))).toBe(1)
  })

  it('reminds when the workspace cannot be read', async () => {
    const dir = await workspaceWith({ 'tool.js': 'x' })
    // No filesystem can resolve a name with a null character.
    expect(reminders(await runIn(dir, { checkMarkers: ['bad\0name'] }, edited()))).toBe(1)
  })

  it('reminds in any folder when onlyWithProjectChecks is off', async () => {
    const dir = await workspaceWith({ 'tool.js': 'x' })
    expect(reminders(await runIn(dir, { onlyWithProjectChecks: false }, edited()))).toBe(1)
  })

  it('honours custom markers', async () => {
    const dir = await workspaceWith({ 'checks.cfg': 'x' })
    expect(reminders(await runIn(dir, { checkMarkers: ['checks.cfg'] }, edited()))).toBe(1)
    expect(reminders(await runIn(dir, { checkMarkers: ['other.cfg'] }, edited()))).toBe(0)
  })

  it('fails loud at load on empty markers while the option is on', async () => {
    const dir = await workspaceWith({})
    await expect(runIn(dir, { checkMarkers: [] }, edited())).rejects.toThrow(/checkMarkers/)
  })
})

describe('syntax-only commands count as a verification', () => {
  const sandboxed = async (command: string): Promise<number> => {
    const dir = await workspaceWith({ 'package.json': JSON.stringify({ scripts: { test: 'vitest' } }) })
    return reminders(await runIn(dir, {}, [
      toolCallResponse('c1', 'edit', { file_path: 'tool.js' }),
      toolCallResponse('c2', 'bash', { command }),
      textResponse('done'),
      textResponse('ok'),
    ]))
  }

  it.each(['node --check jobQueue.js', 'node --check ./src/a.js', 'python -m py_compile inventory_engine.py', 'python3 -m compileall .'])(
    'accepts %s', async (command) => { expect(await sandboxed(command)).toBe(0) },
  )

  it('still reminds after merely running a script', async () => {
    expect(await sandboxed('node jobQueue.js')).toBe(1)
  })
})
