/**
 * The access level each switchable mode runs on: Manual, Plan and Agent each
 * keep the Full, Semi or Sandbox pick the user saved for them, every later
 * session of that mode starts on it, and a pick made from a session that runs
 * the mode applies at once. Other presets keep seeding the access their file
 * declares.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@eddym06/cordis'
import Loader from '@eddym06/cordis-plugin-loader'
import Include from '@eddym06/cordis-plugin-include'
import LlmRuntime from '@eddym06/traceagent-llm'
import SessionStore, { SessionId } from '@eddym06/traceagent-session'
import type { Session } from '@eddym06/traceagent-session'
import SessionProjectionRegistry from '@eddym06/traceagent-session-projection'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import AgentRegistry, { type Agent } from '@eddym06/traceagent-agent'
import AgentLoop from '@eddym06/traceagent-agent-loop'
import FileSettingsProvider from '@eddym06/traceagent-settings-file'
import { remoteErrorOf } from '@eddym06/traceagent-typert-protocol'
import { afterEach, describe, expect, it } from 'vitest'
import AgentPresets, {
  COMPOSITION_FILE, DEFAULT_MODE_ACCESS, METADATA_FILE, SETTINGS_NAMESPACE,
} from '@eddym06/traceagent-agent-presets'
import type { Config } from '@eddym06/traceagent-agent-presets'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const PLUGIN = join(FIXTURES, 'plugins', 'contribute.js')

/** Every temp root created by this file, removed after each test. */
const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** One preset directory with a single tool and optional metadata. */
async function preset(root: string, id: string, access?: string): Promise<void> {
  await mkdir(join(root, id), { recursive: true })
  await writeFile(join(root, id, COMPOSITION_FILE), `- id: tool\n  name: ${JSON.stringify(PLUGIN)}\n  config:\n    tool: shared\n`)
  if (access !== undefined) await writeFile(join(root, id, METADATA_FILE), `access: ${access}\n`)
}

/** What the roster asked of the permission service. */
interface PermissionCalls {
  readonly set: string[]
  readonly live: string[]
  provider?: ((session: Session) => string | undefined) | undefined
}

async function harness(options: {
  permissions?: boolean
  settings?: boolean
  config?: Partial<Config>
} = {}): Promise<{ ctx: Context; calls: PermissionCalls }> {
  const root = await mkdtemp(join(tmpdir(), 'ta-mode-access-'))
  roots.push(root)
  await preset(root, 'agent')
  await preset(root, 'manual', 'workspace-write')
  await preset(root, 'creator', 'danger-full-access')
  await preset(root, 'custom', 'default')
  await preset(root, 'bare')

  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(FIXTURES).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  if (options.settings !== false) {
    const settingsFile = join(root, 'settings.yaml')
    await writeFile(settingsFile, '{}\n')
    await ctx.plugin(FileSettingsProvider, { path: settingsFile, watch: false })
  }
  const calls: PermissionCalls = { set: [], live: [] }
  if (options.permissions !== false) {
    ctx.provide('permissionPresets', {
      names: ['workspace-write', 'semi-access', 'full-access', 'danger-full-access'],
      defaultPreset: 'workspace-write',
      set: (session: Session, name: string) => { calls.set.push(`${String(session.id)}:${name}`) },
      applyLive: (agent: Agent, name: string) => { calls.live.push(`${String(agent.session.id)}:${name}`) },
      provideInitialPreset: (provider: (session: Session) => string | undefined) => {
        calls.provider = provider
        return () => { calls.provider = undefined }
      },
    } as never)
  }
  await ctx.plugin(AgentPresets, {
    default: 'agent', roots: [{ path: root, trust: 'system' }], includeShippedRoot: false, includeUserRoot: false,
    ...options.config,
  })
  return { ctx, calls }
}

async function agentOn(ctx: Context, id: string, presetId: string): Promise<Agent> {
  const handle = await ctx.agents.create({
    sessionId: SessionId(id),
    setup: async (agentCtx: Context) => void await ctx.agentPresets.mount(agentCtx, presetId),
  })
  return handle.agent
}

async function failureOf(operation: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await operation
  } catch (error: unknown) {
    const failure = remoteErrorOf(error)
    if (failure === undefined) throw error
    return { code: failure.code, message: failure.message }
  }
  throw new Error('expected the Remote operation to fail')
}

describe('the access each mode runs on', () => {
  it('reports Full access for every composed switchable mode until the user picks', async () => {
    const { ctx } = await harness()
    expect(DEFAULT_MODE_ACCESS).toBe('full-access')
    // Manual is not composed here, and Creator has no selector.
    expect((await ctx.agentPresets.remoteExportList()).modeAccess).toEqual({
      agent: 'full-access', manual: 'full-access',
    })
  })

  it('takes the deployment default access when one is configured', async () => {
    const { ctx } = await harness({ config: { defaultAccess: 'semi-access' }, settings: false })
    expect(ctx.agentPresets.accessFor('manual')).toBe('semi-access')
  })

  it('saves a pick for every later session and applies it to a session running that mode', async () => {
    const { ctx, calls } = await harness()
    const agent = await agentOn(ctx, 'runs-agent', 'agent')

    await ctx.agentPresets.setAccess(agent, 'agent', 'full-access')

    expect(ctx.settings.get(SETTINGS_NAMESPACE)).toMatchObject({ access: { agent: 'full-access' } })
    expect((await ctx.agentPresets.remoteExportList()).modeAccess).toMatchObject({ agent: 'full-access' })
    expect(calls.live).toEqual(['runs-agent:full-access'])

    // A pick for another mode is saved without touching this session.
    await ctx.agentPresets.setAccess(agent, 'manual', 'semi-access')
    expect(ctx.agentPresets.accessFor('manual')).toBe('semi-access')
    expect(calls.live).toEqual(['runs-agent:full-access'])
  })

  it('refuses an empty id, a mode without a selector and an access the host lacks', async () => {
    const { ctx } = await harness()
    const agent = await agentOn(ctx, 'refusals', 'agent')

    expect(await failureOf(ctx.agentPresets.setAccess(agent, '', 'full-access')))
      .toEqual({ code: 'gateway/bad-request', message: 'mode must be a non-empty string' })
    expect(await failureOf(ctx.agentPresets.setAccess(agent, 'agent', '')))
      .toEqual({ code: 'gateway/bad-request', message: 'access must be a non-empty string' })
    expect(await failureOf(ctx.agentPresets.setAccess(agent, 'creator', 'full-access')))
      .toEqual({ code: 'gateway/bad-request', message: 'mode "creator" has no access selector' })
    expect((await failureOf(ctx.agentPresets.setAccess(agent, 'agent', 'root'))).message)
      .toBe('unknown access "root" (available: workspace-write, semi-access, full-access, danger-full-access)')
  })

  it('saves a pick without a permission service, and accepts any name there', async () => {
    const { ctx } = await harness({ permissions: false })
    const agent = await agentOn(ctx, 'no-permissions', 'agent')
    await ctx.agentPresets.setAccess(agent, 'agent', 'semi-access')
    expect(ctx.agentPresets.accessFor('agent')).toBe('semi-access')
  })

  it('moves a session to the saved access of the mode it switches to', async () => {
    const { ctx, calls } = await harness()
    const agent = await agentOn(ctx, 'switches', 'agent')
    await ctx.agentPresets.setAccess(agent, 'manual', 'semi-access')
    calls.set.length = 0

    expect(await ctx.agentPresets.select(agent, 'manual')).toBe('manual')
    expect(calls.set).toEqual(['switches:semi-access'])
    expect(await ctx.agentPresets.select(agent, 'agent')).toBe('agent')
    expect(calls.set).toEqual(['switches:semi-access', 'switches:full-access'])

    // A pick made while the session runs that mode applies at once.
    await ctx.agentPresets.setAccess(agent, 'agent', 'workspace-write')
    expect(calls.live).toEqual(['switches:workspace-write'])
  })

  it('seeds other presets from their own file, following the default for `default`', async () => {
    const { ctx, calls } = await harness()
    const creator = await agentOn(ctx, 'to-creator', 'bare')
    expect(await ctx.agentPresets.select(creator, 'creator')).toBe('creator')
    const custom = await agentOn(ctx, 'to-custom', 'bare')
    expect(await ctx.agentPresets.select(custom, 'custom')).toBe('custom')
    const bare = await agentOn(ctx, 'to-bare', 'custom')
    expect(await ctx.agentPresets.select(bare, 'bare')).toBe('bare')
    expect(calls.set).toEqual(['to-creator:danger-full-access', 'to-custom:workspace-write'])
  })

  it('starts a fresh session on its mode\'s saved access, and leaves other presets to the default', async () => {
    const { ctx, calls } = await harness()
    const runner = await agentOn(ctx, 'initial', 'agent')
    await ctx.agentPresets.setAccess(runner, 'agent', 'full-access')

    const provider = calls.provider!
    // No mode recorded yet: the deployment default (Agent) decides.
    expect(provider(ctx.sessions.create(SessionId('fresh')))).toBe('full-access')
    const creator = ctx.sessions.create(SessionId('fresh-creator'))
    creator.append('agent-preset/selected', { agentPreset: 'creator' })
    expect(provider(creator)).toBeUndefined()
    const manual = ctx.sessions.create(SessionId('fresh-manual'))
    manual.append('agent-preset/selected', { agentPreset: 'manual' })
    expect(provider(manual)).toBe('full-access')
    // A retired id, recorded or as the default, reads as the mode that replaced it.
    const legacy = ctx.sessions.create(SessionId('fresh-standard'))
    legacy.append('agent-preset/selected', { agentPreset: 'standard' })
    expect(provider(legacy)).toBe('full-access')
  })

  it('reads a retired default as its replacement for new sessions and live picks', async () => {
    const { ctx, calls } = await harness({ config: { default: 'standard' } })
    const runner = await agentOn(ctx, 'legacy-default', 'agent')
    await ctx.agentPresets.setAccess(runner, 'agent', 'semi-access')
    expect(calls.provider!(ctx.sessions.create(SessionId('fresh-legacy')))).toBe('semi-access')
  })
})
