/** External agents: detection, launch, and registration of the enabled ones over the real tool and subagent services. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@eddym06/cordis'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SubagentRuntime from '@eddym06/traceagent-subagent'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { EXTERNAL_AGENTS } from '../src/catalog.ts'
import { detectAgent, launchCommand } from '../src/detect.ts'
import ExternalAgentsGateway from '../src/index.ts'

const entry = (id: string) => EXTERNAL_AGENTS.find(agent => agent.id === id)!
const host = (files: string[], env: Record<string, string> = {}) => ({
  env: { PATH: 'bin', ...env }, home: 'home', platform: 'win32' as const, isFile: (path: string) => files.includes(path),
})

describe('detection', () => {
  it('finds a program on PATH and never claims a sign-in it cannot see', () => {
    expect(detectAgent(entry('opencode'), host([join('bin', 'opencode.cmd')])))
      .toEqual({ installed: true, path: join('bin', 'opencode.cmd'), signedIn: 'unknown' })
    expect(detectAgent(entry('opencode'), host([])).installed).toBe(false)
  })

  it('finds the user\'s Codex and Claude Code, which the installer does not carry', () => {
    expect(detectAgent(entry('codex'), host([])).installed).toBe(false)
    expect(detectAgent(entry('codex'), host([join('home', '.codex/auth.json')]))).toEqual({ installed: false, path: '', signedIn: 'yes' })
    expect(detectAgent(entry('codex'), host([join('bin', 'codex.cmd')]))).toEqual({ installed: true, path: join('bin', 'codex.cmd'), signedIn: 'unknown' })
    expect(detectAgent(entry('claude-code'), host([join('bin', 'claude.exe')])).path).toBe(join('bin', 'claude.exe'))
  })

  it('does not take a Claude Code script shim, because the SDK would pass its arguments through the command interpreter', () => {
    expect(detectAgent(entry('claude-code'), host([join('bin', 'claude.cmd')])).installed).toBe(false)
  })

  it('trusts the generic name `agent` only inside a Cursor directory', () => {
    expect(detectAgent(entry('cursor'), host([join('bin', 'agent.exe')])).installed).toBe(false)
    const cursor = join('data', 'cursor-agent', 'agent.cmd')
    expect(detectAgent(entry('cursor'), host([cursor], { LOCALAPPDATA: 'data' })).path).toBe(cursor)
  })

  it('runs a script shim through the command interpreter and an executable directly', () => {
    expect(launchCommand('C:\\x\\opencode.cmd', ['acp'], 'cmd.exe'))
      .toEqual({ command: 'cmd.exe', args: ['/d', '/c', 'C:\\x\\opencode.cmd', 'acp'] })
    expect(launchCommand('C:\\x\\goose.exe', ['acp'], 'cmd.exe')).toEqual({ command: 'C:\\x\\goose.exe', args: ['acp'] })
  })
})

class StubSubprocess extends Service {
  constructor(ctx: Context) {
    super(ctx, 'subprocess')
  }
}

/** A settings service holding one section that the test changes in place. */
class StubSettings extends Service {
  values: Record<string, unknown> = {}
  private changed: () => void = () => {}

  constructor(ctx: Context) {
    super(ctx, 'settings')
  }

  installSection(_owner: Context, _ns: string, _schema: unknown, _entry: unknown, hooks: {
    setSource: (current: () => unknown) => void
    onChange: () => void
  }): void {
    this.changed = hooks.onChange
    hooks.setSource(() => this.values)
    hooks.onChange()
  }

  set(values: Record<string, unknown>): void {
    this.values = values
    this.changed()
  }
}

let directory: string | undefined

afterEach(() => {
  vi.unstubAllEnvs()
  if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
})

describe('registration', () => {
  async function boot() {
    directory = mkdtempSync(join(tmpdir(), 'ta-external-'))
    writeFileSync(join(directory, process.platform === 'win32' ? 'goose.exe' : 'goose'), '')
    vi.stubEnv('PATH', directory)
    vi.stubEnv('Path', directory)
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(SubagentRuntime)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(StubSubprocess as never, {} as never)
    await ctx.plugin(StubSettings as never, {} as never)
    await ctx.plugin(ExternalAgentsGateway)
    const settings = ctx.get('settings') as unknown as StubSettings
    const gateway = ctx.get('externalAgents') as unknown as ExternalAgentsGateway
    const agent = async (id: string) => (await gateway.list()).agents.find(row => row.id === id)!
    return { ctx, settings, agent }
  }

  it('registers a tool for an enabled agent that is found, and removes it when disabled', async () => {
    const { ctx, settings, agent } = await boot()
    expect(ctx.tools.get('subagent_goose')).toBeUndefined()

    settings.set({ goose_enabled: true, goose_note: 'for refactors' })
    expect(await agent('goose')).toMatchObject({ installed: true, active: true, error: '' })
    expect(ctx.tools.get('subagent_goose')).toBeDefined()
    const prompt = await ctx.systemPrompt.assemble()
    expect(JSON.stringify(prompt)).toContain('subagent_goose: Goose. for refactors')

    settings.set({ goose_enabled: false })
    expect(await agent('goose')).toMatchObject({ active: false })
    expect(ctx.tools.get('subagent_goose')).toBeUndefined()
  })

  it('registers nothing for an enabled agent that is not installed', async () => {
    const { ctx, settings, agent } = await boot()
    settings.set({ opencode_enabled: true })

    expect(await agent('opencode')).toMatchObject({ installed: false, active: false })
    expect(ctx.tools.get('subagent_opencode')).toBeUndefined()
  })
})
