import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { McpGateServer } from '@eddym06/traceagent-host-mcp-manager'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import * as mcpClient from '@eddym06/traceagent-mcp-client'
import SkillRegistry from '@eddym06/traceagent-skill'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime from '@eddym06/traceagent-tools'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import ExtensionManagerGateway, { type Config } from '../src/index.ts'
import { internals } from '../src/internals.ts'
import type { ExtensionView } from '../src/types.ts'
import { FakeComputer, FakePublisher, freePort } from './stand-in.ts'

const original = { ...internals }
const closers: (() => Promise<unknown>)[] = []

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  Object.assign(internals, original)
  vi.unstubAllEnvs()
})

const copy = { header: 'Agent3D', allow: 'Permitir', refuse: 'No permitir' }
const connect = { id: 'agent3d' as const, copy }

interface Setup {
  config?: Partial<Config>
  /** Runs before the plugin. */
  before?: (computer: FakeComputer, port: number) => Promise<unknown>
  /** Content of the state file. */
  state?: string
  /** Whether the test chooses the state file; the default one is used otherwise. */
  ownState?: boolean
}

/** A Windows computer with the plugin, a publisher, and nothing installed. */
async function harness(setup: Setup = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'extension-manager-'))
  closers.push(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const publisher = await new FakePublisher().start()
  closers.push(() => publisher.stop())
  const computer = new FakeComputer(join(folder, 'Programs', 'Agent3D'), publisher.file)
  closers.push(() => computer.stop())
  Object.assign(internals, {
    platform: 'win32', defaultDirectory: () => computer.directory, releases: publisher.source, run: computer.run, launch: computer.launch,
  })
  const port = await freePort()
  await setup.before?.(computer, port)
  const stateFile = join(folder, 'home', 'extensions.json')
  const ctx = new Context()
  closers.push(() => ctx.fiber.dispose())
  const warnings: string[] = []
  ctx.on('logger/message' as never, ((message: { args: unknown[] }) => { warnings.push(String(message.args[0])) }) as never)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SkillRegistry)
  const offered = new Map<string, McpGateServer>()
  ctx.provide('mcpManager', {
    provide: (server: McpGateServer) => {
      offered.set(server.serverName, server)
      return () => { offered.delete(server.serverName) }
    },
  } as never)
  if (setup.state !== undefined) {
    await writeFile(join(folder, 'extensions.json'), setup.state)
  }
  await ctx.plugin(ExtensionManagerGateway, {
    port, probeMs: 20, startTimeoutMs: 1500,
    ...setup.ownState === false ? {} : { stateFile: setup.state === undefined ? stateFile : join(folder, 'extensions.json') },
    ...setup.config,
  })
  const gateway = ctx.get('extensionManager') as ExtensionManagerGateway
  const view = async (): Promise<ExtensionView> => (await gateway.listExtensions())[0] as ExtensionView
  /** Wait for the action in progress to end. */
  const settled = () => vi.waitFor(async () => {
    const now = await view()
    expect(now.activity).toBeNull()
    return now
  }, { timeout: 10_000, interval: 10 })
  const until = (facts: Partial<ExtensionView>) =>
    vi.waitFor(async () => { expect(await view()).toMatchObject(facts) }, { timeout: 10_000, interval: 10 })
  const tools = () => ctx.tools.schemas().map(({ name }) => name)
  return { ctx, gateway, computer, publisher, port, folder, stateFile, offered, view, settled, until, tools }
}

const installed = (computer: FakeComputer) => computer.place()
const open = (computer: FakeComputer, port: number) => computer.open(port)

describe('extensionManager', () => {
  it('publishes its methods under its own namespace', async () => {
    const { gateway } = await harness()
    expect(gateway.typertRemote).toMatchObject({ serviceKey: 'extensionManager', namespace: 'extensionManager' })
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual([
      'cancelExtension', 'disconnectExtension', 'installExtension', 'listExtensions', 'openExtension', 'uninstallExtension',
    ])
  })

  it('asks nothing of the computer before a page or a saved choice wants it', async () => {
    const asked = vi.spyOn(globalThis, 'fetch')
    closers.push(() => { asked.mockRestore(); return Promise.resolve() })
    const { ctx, view } = await harness({ before: open })
    await ctx.fiber.await()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(asked).not.toHaveBeenCalled()
    expect(await view()).toMatchObject({ running: true })
  })

  it('remembers its choices in the home of this installation unless told otherwise', async () => {
    const home = await mkdtemp(join(tmpdir(), 'extension-home-'))
    closers.push(() => rm(home, { recursive: true, force: true }))
    vi.stubEnv('TA_HOME', home)
    const { gateway, settled } = await harness({ ownState: false, before: open })
    await gateway.openExtension(connect)
    await settled()
    expect(JSON.parse(await readFile(taHomePath('extensions.json'), 'utf8'))).toEqual({ agent3d: { enabled: true, copy } })
  })

  describe('before it is installed', () => {
    it('offers the published installer and asks for it once', async () => {
      const { until, publisher, offered, tools } = await harness()
      await until({ installed: false, running: false, enabled: false, installer: { state: 'ready', version: '1.4.0', bytes: 300_000 } })
      await until({ problem: null })
      expect(publisher.lookups).toBe(1)
      expect(offered.size).toBe(0)
      expect(tools()).toEqual([])
    })

    it('says that nothing is published, and that the versions could not be read', async () => {
      const { until, publisher } = await harness({ config: { releaseCacheMs: 0 } })
      publisher.release = { status: 404, body: '' }
      await until({ installer: { state: 'unpublished', version: '', bytes: 0 } })
      publisher.release = { status: 500, body: '' }
      await until({ installer: { state: 'unknown', version: '', bytes: 0 } })
    })

    it('says that other systems have no installer, and does not look for one there', async () => {
      const { view, until, gateway, settled, publisher, computer } = await harness()
      internals.platform = 'linux'
      await computer.place()
      await view()
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ problem: { code: 'unsupported' }, installer: { state: 'unsupported' } })
      await until({ installed: false })
      expect(publisher.lookups).toBeLessThanOrEqual(1)
    })
  })

  describe('installing', () => {
    it('downloads the installer, checks it, runs it without windows, and connects the program', async () => {
      const { gateway, settled, computer, stateFile, offered, view } = await harness()
      const started = await gateway.installExtension(connect)
      expect(started.activity).toEqual({ phase: 'downloading', percent: 0 })
      const done = await settled()
      expect(done).toMatchObject({ installed: true, version: '1.4.0', enabled: true, running: false, problem: null })
      expect(computer.runs).toEqual([{ command: expect.stringMatching(/Agent3D-Instalar-1\.4\.0\.exe$/) as string, args: ['/silencioso'] }])
      // The download does not stay behind.
      await expect(readFile(computer.runs[0]?.command ?? '')).rejects.toThrow('ENOENT')
      expect(JSON.parse(await readFile(stateFile, 'utf8'))).toEqual({ agent3d: { enabled: true, copy } })
      expect([...offered.keys()]).toEqual(['agent3d'])
      expect((await view()).toolCount).toBe(0)
    })

    it('runs nothing when the file is not the published one', async () => {
      const { gateway, settled, computer, publisher } = await harness()
      publisher.digest = `sha256:${'0'.repeat(64)}`
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ installed: false, enabled: false, problem: { code: 'checksum' } })
      expect(computer.runs).toEqual([])
    })

    it('stops a download when the user cancels it, and starts one action at a time', async () => {
      const { gateway, view, computer, publisher } = await harness()
      publisher.download = 'endless'
      await gateway.installExtension(connect)
      await vi.waitFor(async () => { expect((await view()).activity).toEqual({ phase: 'downloading', percent: 33 }) })
      expect(await gateway.uninstallExtension(connect)).toMatchObject({ activity: { phase: 'downloading' } })
      expect(await gateway.cancelExtension(connect)).toMatchObject({ activity: null, problem: { code: 'cancelled' }, installed: false })
      expect(computer.runs).toEqual([])
      // With nothing in progress there is nothing to cancel.
      expect(await gateway.cancelExtension(connect)).toMatchObject({ activity: null })
    })

    it.each([
      ['the system does not run it', new Error('EACCES'), 'EACCES'],
      ['it ends with an error', { code: 1, stdout: '', stderr: 'No space left.\n' }, 'No space left.'],
      ['it leaves nothing behind', { code: 0, stdout: '', stderr: ' odd ' }, 'odd'],
    ])('explains an installer that fails because %s', async (_case, refusal, detail) => {
      const { gateway, settled, computer } = await harness()
      computer.refusal = refusal
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ installed: false, enabled: false, problem: { code: 'installer', detail } })
    })

    it('says that nothing is published when Install is pressed before that is known', async () => {
      const { gateway, settled, publisher } = await harness()
      publisher.release = { status: 404, body: '' }
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ problem: { code: 'unpublished', detail: '' } })
    })

    it('reports a failure of this program as one', async () => {
      const { gateway, settled, folder } = await harness({ before: async (computer) => { await writeFile(join(computer.directory, '..', '..', 'home'), '') } })
      expect(folder).not.toBe('')
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ problem: { code: 'installer', detail: expect.stringContaining('E') as string } })
    })

    it('uses an installer of this computer in place of the published one', async () => {
      const { gateway, settled, until, computer, publisher, folder } = await harness({ config: { installer: join(tmpdir(), 'none', 'Agent3D-Instalar-9.9.9.exe') } })
      await until({ installer: { state: 'unknown', version: '', bytes: 0 } })
      await gateway.installExtension(connect)
      expect(await settled()).toMatchObject({ problem: { code: 'missing' } })
      expect(publisher.lookups).toBe(0)
      expect(computer.runs).toEqual([])

      const file = join(folder, 'Agent3D-Instalar-2.0.0.exe')
      await writeFile(file, publisher.file)
      const local = await harness({ config: { installer: file }, before: async () => { internals.platform = 'win32' } })
      await local.until({ installer: { state: 'ready', version: '2.0.0', bytes: 300_000 } })
      await local.gateway.installExtension(connect)
      expect(await local.settled()).toMatchObject({ installed: true, enabled: true, problem: null })
      expect(local.computer.runs).toEqual([{ command: file, args: ['/silencioso'] }])
      // The user's own file stays.
      expect((await readFile(file)).byteLength).toBe(300_000)
      const other = join(folder, 'build.exe')
      await writeFile(other, 'x')
      await (await harness({ config: { installer: other } })).until({ installer: { state: 'ready', version: '', bytes: 1 } })
    })
  })

  describe('opening', () => {
    it('opens the installed program without a browser window and gives the agent its tools and its guide', async () => {
      const { ctx, gateway, settled, computer, port, tools } = await harness({ before: installed })
      await gateway.openExtension(connect)
      const view = await settled()
      expect(view).toMatchObject({ installed: true, running: true, enabled: true, toolCount: 1, address: `http://127.0.0.1:${String(port)}/`, problem: null })
      expect(computer.launches).toEqual([{ command: join(computer.directory, 'Agent3D.exe'), args: ['/sin-navegador'], env: { AGENT3D_PORT: String(port) } }])
      expect(tools()).toEqual(['mcp__agent3d__scene'])
      expect((await ctx.skills.list({ cwd: computer.directory })).map(skill => skill.name)).toEqual(['agent3d'])
      // A second press finds it open and changes nothing.
      await gateway.openExtension(connect)
      await settled()
      expect(computer.launches).toHaveLength(1)
    })

    it('connects a copy the user opened by hand, which is not installed', async () => {
      const { gateway, settled, computer, until } = await harness({ before: open })
      await until({ installed: false, running: true, enabled: false, toolCount: 0 })
      await gateway.openExtension(connect)
      expect(await settled()).toMatchObject({ installed: false, running: true, enabled: true, toolCount: 1, problem: null })
      expect(computer.launches).toEqual([])
      await computer.program?.stop()
      await until({ running: false, toolCount: 0, address: '' })
      await computer.open((await harness()).port)
    })

    it('tells the name of the open project, and keeps it while the program does not answer', async () => {
      const { computer, until, view } = await harness({ before: open, config: { projectCacheMs: 20 } })
      await until({ project: 'Prensa de banco' })
      if (computer.program === undefined) throw new Error('nothing is open')
      computer.program.state = 'not JSON'
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(await view()).toMatchObject({ project: 'Prensa de banco' })
      await computer.program.stop()
      await until({ project: '', running: false })
    })

    it('connects again when the program opens again', async () => {
      const { gateway, settled, computer, until, port } = await harness({ before: open })
      await gateway.openExtension(connect)
      await settled()
      await computer.program?.stop()
      await until({ running: false, toolCount: 0 })
      await computer.open(port)
      await until({ running: true, toolCount: 1 })
    })

    it('finds a program that moved to another port because its own was taken', async () => {
      const { gateway, settled, port } = await harness({
        before: async (computer, own) => {
          (await computer.open(own)).health = 'another program'
          for (let candidate = own + 1; candidate <= own + 10; candidate++) {
            if (await computer.open(candidate).then(() => true, () => false)) return
          }
        },
      })
      await gateway.openExtension(connect)
      const view = await settled()
      expect(view).toMatchObject({ running: true, toolCount: 1, problem: null })
      expect(Number(new URL(view.address).port)).toBeGreaterThan(port)
    })

    it('says when another program has its port, and when there is nothing to open', async () => {
      const taken = await harness({ before: async (computer, port) => { (await computer.open(port)).health = '{}' } })
      await taken.gateway.openExtension(connect)
      expect(await taken.settled()).toMatchObject({ running: false, problem: { code: 'port' } })
      const nothing = await harness()
      await nothing.gateway.openExtension(connect)
      expect(await nothing.settled()).toMatchObject({ problem: { code: 'missing' } })
    })

    it('explains a program that does not open', async () => {
      const refused = await harness({ before: installed })
      refused.computer.launchError = new Error('blocked')
      await refused.gateway.openExtension(connect)
      expect(await refused.settled()).toMatchObject({ problem: { code: 'start', detail: 'blocked' } })
      const slow = await harness({ before: installed, config: { startTimeoutMs: 100 } })
      slow.computer.answers = false
      await slow.gateway.openExtension(connect)
      expect(await slow.settled()).toMatchObject({ running: false, problem: { code: 'start', detail: '' } })
    })

    it('explains a program that opens and refuses the agent', async () => {
      const { gateway, settled } = await harness({
        before: async (computer, port) => { (await computer.open(port)).broken = true }, config: { startTimeoutMs: 400 },
      })
      await gateway.openExtension(connect)
      expect(await settled()).toMatchObject({ running: true, toolCount: 0, problem: { code: 'start', detail: expect.stringContaining('broken') as string } })
    })

    it('explains that a server of its name was added by hand', async () => {
      const { ctx, gateway, settled } = await harness({ before: open, config: { startTimeoutMs: 200 } })
      await ctx.plugin(mcpClient, { transport: 'streamable-http', serverName: 'agent3d', url: 'http://127.0.0.1:1/mcp/' })
      await gateway.openExtension(connect)
      expect(await settled()).toMatchObject({ toolCount: 0, problem: { code: 'start', detail: expect.stringContaining('agent3d') as string } })
    })

    it('keeps the facts of the last look when one fails, and says nothing about a program that says nothing', async () => {
      const { ctx, gateway, settled, offered, until } = await harness({
        before: async (computer, port) => { (await computer.open(port)).instructions = undefined },
      })
      let failures = 2
      const provide = ctx.mcpManager.provide.bind(ctx.mcpManager)
      vi.spyOn(ctx.mcpManager, 'provide').mockImplementation((server) => {
        if (failures-- > 0) throw new Error('not now')
        return provide(server)
      })
      await gateway.openExtension(connect)
      expect(await settled()).toMatchObject({ running: true, toolCount: 1 })
      await until({ toolCount: 1 })
      await vi.waitFor(() => { expect(offered.size).toBe(1) })
      ctx.emit('mcp/connection', { serverName: 'other', status: { state: 'connected', instructions: 'Something else.' } })
      expect(offered.get('agent3d')?.instructions?.()).toMatch(/^The user sees the same project/)
    })

    it('stays connected to a program that is busy with a long calculation', async () => {
      const { gateway, settled, computer, view, tools } = await harness({ before: open, config: { probeTimeoutMs: 200 } })
      await gateway.openExtension(connect)
      await settled()
      if (computer.program !== undefined) computer.program.silent = true
      await new Promise(resolve => setTimeout(resolve, 500))
      expect(await view()).toMatchObject({ running: true })
      expect(tools()).toEqual(['mcp__agent3d__scene'])
    })

    it('asks its questions in the language of the page that opened it last', async () => {
      const { gateway, settled, stateFile, tools } = await harness({ before: open })
      await gateway.openExtension(connect)
      await settled()
      const english = { header: 'Agent3D', allow: 'Allow', refuse: 'Do not allow' }
      await gateway.openExtension({ id: 'agent3d', copy: english })
      expect(await settled()).toMatchObject({ toolCount: 1, problem: null })
      expect(JSON.parse(await readFile(stateFile, 'utf8'))).toEqual({ agent3d: { enabled: true, copy: english } })
      expect(tools()).toEqual(['mcp__agent3d__scene'])
    })
  })

  describe('after a restart', () => {
    const state = JSON.stringify({ agent3d: { enabled: true, copy } })

    it('connects by itself the program the user let the agent use', async () => {
      const { until, offered } = await harness({ state, before: open })
      await until({ enabled: true, running: true, toolCount: 1 })
      expect([...offered.keys()]).toEqual(['agent3d'])
    })

    it.each(['{}', 'not JSON'])('starts without a choice when the file says %s', async (text) => {
      const { view } = await harness({ state: text, before: open })
      expect(await view()).toMatchObject({ enabled: false, running: true, toolCount: 0 })
    })

    it('is not installed when the registry cannot be read', async () => {
      const { view } = await harness({ before: (computer) => { computer.registered = undefined; return Promise.resolve() } })
      expect(await view()).toMatchObject({ installed: false })
    })

    it('finds a copy installed in a folder the user chose, and looks the folder up once', async () => {
      const { view, computer, until } = await harness({
        before: async (computer) => {
          computer.registered = join(computer.directory, '..', 'Elsewhere')
          await computer.place(computer.registered)
        },
      })
      expect(await view()).toMatchObject({ installed: true, version: '1.4.0' })
      computer.registered = ''
      await until({ installed: true })
    })
  })

  describe('removing', () => {
    it('uninstalls the program, takes its tools away, and keeps nothing connected', async () => {
      const { gateway, settled, computer, tools, offered, stateFile, ctx, folder } = await harness({ before: installed })
      await gateway.openExtension(connect)
      await settled()
      expect((await gateway.uninstallExtension(connect)).activity).toEqual({ phase: 'uninstalling', percent: 0 })
      expect(await settled()).toMatchObject({ installed: false, running: false, enabled: false, toolCount: 0, problem: null })
      expect(computer.runs).toEqual([{ command: join(computer.directory, 'Agent3D.exe'), args: ['/desinstalar', '/silencioso'] }])
      expect(tools()).toEqual([])
      expect(offered.size).toBe(0)
      expect(await ctx.skills.list({ cwd: folder })).toEqual([])
      expect(JSON.parse(await readFile(stateFile, 'utf8'))).toMatchObject({ agent3d: { enabled: false } })
    })

    it('does not close a project with unsaved changes', async () => {
      const { gateway, settled, computer } = await harness({
        before: async (computer, port) => {
          await computer.place()
          ;(await computer.open(port)).dirty = true
        },
      })
      await gateway.uninstallExtension(connect)
      expect(await settled()).toMatchObject({ installed: true, running: true, problem: { code: 'unsaved' } })
      expect(computer.runs).toEqual([])
    })

    it.each([
      ['the system does not run it', { refusal: new Error('EACCES') }, 'EACCES'],
      ['it ends with an error', { refusal: { code: 2, stdout: '', stderr: 'in use\n' } }, 'in use'],
      ['the folder stays', { removes: false }, ''],
    ])('explains that it could not be removed because %s', async (_case, trouble, detail) => {
      const { gateway, settled, computer } = await harness({ before: installed, config: { startTimeoutMs: 100 } })
      Object.assign(computer, trouble)
      await gateway.uninstallExtension(connect)
      expect(await settled()).toMatchObject({ installed: true, problem: { code: 'uninstall', detail } })
    })

    it('reports an open program that does not say whether its project is saved', async () => {
      const { gateway, settled, computer } = await harness({
        before: async (computer, port) => {
          await computer.place()
          await computer.open(port)
        },
      })
      if (computer.program !== undefined) computer.program.state = 'not JSON'
      await gateway.uninstallExtension(connect)
      expect(await settled()).toMatchObject({ installed: true, problem: { code: 'uninstall' } })
      expect(computer.runs).toEqual([])
    })

    it('has nothing to remove when it is not installed', async () => {
      const { gateway, settled } = await harness()
      await gateway.uninstallExtension(connect)
      expect(await settled()).toMatchObject({ problem: { code: 'missing' } })
    })

    it('takes the tools away and leaves the program open when the user disconnects it', async () => {
      const { gateway, settled, tools, offered, computer } = await harness({ before: open })
      await gateway.openExtension(connect)
      await settled()
      expect(await gateway.disconnectExtension(connect)).toMatchObject({ enabled: false, running: true, toolCount: 0 })
      expect(tools()).toEqual([])
      expect(offered.size).toBe(0)
      expect(computer.runs).toEqual([])
    })
  })

  describe('when the model asks for it', () => {
    const state = JSON.stringify({ agent3d: { enabled: true, copy } })
    const signal = new AbortController().signal

    it('opens the closed program, waits for its tools, and passes on what it says about itself', async () => {
      const { offered, computer, tools } = await harness({ state, before: installed })
      const server = await vi.waitFor(() => offered.get('agent3d') ?? Promise.reject(new Error('not offered yet')))
      expect(server.description).toContain('3D workbench')
      expect(server.instructions?.()).not.toContain('Read the scene first.')
      await server.start?.(signal)
      expect(tools()).toEqual(['mcp__agent3d__scene'])
      expect(server.instructions?.()).toMatch(/^Read the scene first\.\n\n/)
      await server.start?.(signal)
      expect(computer.launches).toHaveLength(1)
    })

    it.each([
      ['it is closed and was not installed from here', {}, 'Ask the user to open it'],
      ['it does not open', { before: async (computer: FakeComputer) => { computer.answers = false; await computer.place() } }, 'did not finish opening'],
    ])('tells the model what to ask the user when %s', async (_case, setup, text) => {
      const { offered } = await harness({ state, config: { startTimeoutMs: 100 }, ...setup })
      const server = await vi.waitFor(() => offered.get('agent3d') ?? Promise.reject(new Error('not offered yet')))
      await expect(server.start?.(signal)).rejects.toThrow(text)
    })

    it('stops waiting when the call is cancelled', async () => {
      const { offered, computer } = await harness({
        state, before: async (computer) => { computer.answers = false; await computer.place() },
      })
      const server = await vi.waitFor(() => offered.get('agent3d') ?? Promise.reject(new Error('not offered yet')))
      await expect(server.start?.(AbortSignal.abort(new Error('the turn ended')))).rejects.toThrow('the turn ended')
      expect(computer.launches).toEqual([])
      const stop = new AbortController()
      const started = server.start?.(stop.signal)
      await vi.waitFor(() => { expect(computer.launches).toHaveLength(1) })
      stop.abort(new Error('the turn ended later'))
      await expect(started).rejects.toThrow('the turn ended later')
    })

    it('says that it is busy while the user uninstalls it', async () => {
      const { offered, gateway, computer } = await harness({ state, before: installed, config: { startTimeoutMs: 300 } })
      const server = await vi.waitFor(() => offered.get('agent3d') ?? Promise.reject(new Error('not offered yet')))
      computer.removes = false
      await gateway.uninstallExtension(connect)
      await expect(server.start?.(signal)).rejects.toThrow('Agent3D is not ready: uninstall')
      computer.removes = true
      await gateway.uninstallExtension(connect)
      await expect(server.start?.(signal)).rejects.toThrow('Agent3D is not ready: busy')
    })
  })
})
