import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import type { EnvyLockSharedValue } from '@eddym06/traceagent-envylock'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import McpManagerGateway from '../src/index.ts'

const PATCH = `- insert:
    - id: mcp-fetch
      name: '@eddym06/traceagent-mcp-client'
      config:
        serverName: fetch
        description: 'Reads web pages.'
        transport: stdio
        command: uvx
        args:
          - mcp-server-fetch
`

const contexts: Context[] = []
const directories: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  vi.unstubAllEnvs()
})

async function harness(content: string | null = PATCH, vault = true) {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-manager-'))
  directories.push(dir)
  const patchPath = join(dir, 'cordis.patch.yml')
  if (content !== null) await writeFile(patchPath, content)
  const names = ['mcp__fetch__get', 'mcp__fetch__list', 'bash']
  const sections: { name: string; order: number; text: () => string }[] = []
  const removed = vi.fn()
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('tools', { register: vi.fn(() => () => {}), restrict: vi.fn(() => () => {}), schemas: () => names.map(name => ({ name, description: `${name} tool`, parameters: {} })) })
  ctx.provide('systemPrompt', {
    section(section: { name: string; order: number; text: () => string }) {
      sections.push(section)
      return removed
    },
  })
  const saveShared = vi.fn((_items: readonly EnvyLockSharedValue[]) => Promise.resolve())
  const removeSecret = vi.fn(() => Promise.resolve(true))
  if (vault) ctx.provide('envylock', { saveShared, remove: removeSecret, mask: (text: string) => text.replaceAll('hunter22', '***') } as never)
  ctx.provide('subprocess', {
    resolveExecutable: (name: string) => name === 'npx' ? Promise.resolve('/bin/npx') : Promise.reject(new Error('not found')),
  } as never)
  await ctx.plugin(McpManagerGateway, { patchPath })
  const gateway = ctx.get('mcpManager') as McpManagerGateway
  return { ctx, gateway, patchPath, sections, removed, saveShared, removeSecret }
}

describe('McpManagerGateway', () => {
  it('publishes the server methods under the mcpManager namespace', async () => {
    const { gateway } = await harness()
    expect(gateway.typertRemote).toMatchObject({ serviceKey: 'mcpManager', namespace: 'mcpManager' })
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual(['addServer', 'checkLaunchers', 'describeServer', 'listServers', 'removeServer'])
  })

  it('lists rows with live tool counts and reports the file it read', async () => {
    const { gateway, patchPath } = await harness()
    const snapshot = await gateway.listServers()
    expect(snapshot.path).toBe(patchPath)
    expect(snapshot.rows).toHaveLength(1)
    expect(snapshot.rows[0]).toMatchObject({ id: 'mcp-fetch', serverName: 'fetch', toolCount: 2, description: 'Reads web pages.' })
    expect(snapshot.rows[0]?.toolTokens).toBeGreaterThan(0)
  })

  it('treats a missing patch file as an empty profile', async () => {
    const { gateway } = await harness(null)
    expect((await gateway.listServers()).rows).toEqual([])
  })

  it('registers one prompt section whose text follows the file and leaves on disposal', async () => {
    const { gateway, sections, removed, ctx } = await harness()
    expect(sections).toHaveLength(1)
    expect(sections[0]).toMatchObject({ name: 'mcp-server-guide', order: 900_000_000 })
    await gateway.listServers()
    expect(sections[0]!.text()).toContain('- fetch: Reads web pages.')
    await ctx.fiber.dispose()
    expect(removed).toHaveBeenCalledOnce()
  })

  it('adds a described server to the file and the guide, keeping existing rows', async () => {
    const { gateway, patchPath, sections } = await harness()
    const result = await gateway.addServer({
      serverName: 'files', transport: 'stdio', command: 'npx', args: ['-y', 'srv'], description: 'Reads local files.',
    })
    expect(result).toEqual({ ok: true, rowId: 'mcp-files', describing: false })
    const text = await readFile(patchPath, 'utf8')
    expect(text.startsWith(PATCH)).toBe(true)
    expect(text).toContain('serverName: \'files\'')
    expect(sections[0]!.text()).toContain('- files: Reads local files.')
  })

  it('offers the model a server that another plugin provides until it is withdrawn, without listing it', async () => {
    const { gateway, patchPath, sections } = await harness()
    const server = { serverName: 'bench', description: 'A bench.' }
    const withdraw = gateway.provide(server)
    await vi.waitFor(() => { expect(sections[0]!.text()).toContain('- bench: A bench.') })
    expect((await gateway.listServers()).rows.map(row => row.serverName)).toEqual(['fetch'])
    expect(sections[0]!.text()).toContain('- bench: A bench.')
    expect(() => gateway.provide({ ...server })).toThrow('already provided')
    expect((await gateway.addServer({ serverName: 'bench', transport: 'stdio', command: 'x' })).error).toContain('already exists')
    expect(await readFile(patchPath, 'utf8')).toBe(PATCH)

    withdraw()
    await vi.waitFor(() => { expect(sections[0]!.text()).not.toContain('bench') })
    const withdrawAgain = gateway.provide({ ...server })
    withdraw()
    await gateway.listServers()
    expect(sections[0]!.text()).toContain('- bench: A bench.')
    withdrawAgain()
  })

  it('refuses a duplicate name and an invalid request without touching the file', async () => {
    const { gateway, patchPath } = await harness()
    const duplicate = await gateway.addServer({ serverName: 'fetch', transport: 'stdio', command: 'x' })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error).toContain('already exists')
    const invalid = await gateway.addServer({ serverName: 'bad name', transport: 'stdio', command: 'x' })
    expect(invalid.ok).toBe(false)
    expect(invalid.error).toContain('serverName')
    expect(await readFile(patchPath, 'utf8')).toBe(PATCH)
  })

  it('removes a row and reports an unknown one', async () => {
    const { gateway, patchPath } = await harness()
    expect(await gateway.removeServer({ id: 'nope' })).toMatchObject({ ok: false })
    expect(await gateway.removeServer({ id: 'mcp-fetch' })).toEqual({ ok: true, rowId: 'mcp-fetch' })
    expect(await readFile(patchPath, 'utf8')).not.toContain('mcp-fetch')
    expect((await gateway.listServers()).rows).toEqual([])
  })

  const keyed = {
    serverName: 'git-hub', transport: 'streamable-http' as const, url: 'https://x.test/mcp', description: 'Repos.',
    headers: { Authorization: 'Bearer {{TOKEN}}' }, secrets: [{ key: 'TOKEN', label: 'GitHub token', value: 'hunter22' }],
  }

  it('keeps a private value in the vault and only its name in the file, and deletes both together', async () => {
    const { gateway, patchPath, saveShared, removeSecret } = await harness()
    expect(await gateway.addServer(keyed)).toMatchObject({ ok: true })
    expect(saveShared).toHaveBeenCalledWith([{
      name: 'MCP_GIT_HUB_TOKEN', label: 'GitHub token', purpose: 'Used by the "git-hub" connector.', value: 'hunter22',
    }])
    const text = await readFile(patchPath, 'utf8')
    expect(text).toContain('Authorization: \'Bearer [EnvyLock:MCP_GIT_HUB_TOKEN]\'')
    expect(text).not.toContain('hunter22')
    // A repeated request must not replace the key that is in use.
    expect(await gateway.addServer(keyed)).toMatchObject({ ok: false })
    expect(saveShared).toHaveBeenCalledOnce()
    // A name the user wrote into the row by hand belongs to the user.
    await writeFile(patchPath, text.replace('        url:', '        env:\n          B: \'[EnvyLock:MY_KEY]\'\n        url:'))
    await gateway.removeServer({ id: 'mcp-git-hub' })
    expect(removeSecret.mock.calls).toEqual([[{ name: 'MCP_GIT_HUB_TOKEN', scope: 'global' }]])
  })

  it('adds nothing when a private value cannot be kept', async () => {
    const { gateway, patchPath, saveShared } = await harness()
    expect((await gateway.addServer({ ...keyed, secrets: [] })).error).toContain('no value was given for TOKEN')
    saveShared.mockRejectedValueOnce(new Error('hunter22 is too short'))
    expect((await gateway.addServer(keyed)).error).toBe('*** is too short')
    expect(await readFile(patchPath, 'utf8')).toBe(PATCH)
    const without = await harness(PATCH, false)
    expect((await without.gateway.addServer(keyed)).error).toContain('no EnvyLock vault')
    expect(await without.gateway.removeServer({ id: 'mcp-fetch' })).toMatchObject({ ok: true })
  })

  it('creates the profile folder, and forgets the private value when the file cannot be written', async () => {
    const { ctx, removeSecret } = await harness(null)
    const dir = await mkdtemp(join(tmpdir(), 'mcp-manager-'))
    directories.push(dir)
    const at = async (patchPath: string): Promise<McpManagerGateway> => {
      const child = new Context()
      contexts.push(child)
      for (const name of ['tools', 'systemPrompt', 'subprocess', 'envylock']) child.provide(name, ctx.get(name))
      await child.plugin(McpManagerGateway, { patchPath })
      return child.get('mcpManager') as McpManagerGateway
    }
    const missing = join(dir, 'profiles', 'web', 'cordis.patch.yml')
    expect(await (await at(missing)).addServer(keyed)).toMatchObject({ ok: true })
    expect(await readFile(missing, 'utf8')).toContain('git-hub')
    const gateway = await at(join(dir, 'other.yml'))
    const locked = vi.spyOn(gateway as unknown as { edit: () => Promise<never> }, 'edit').mockRejectedValue(new Error('disk full'))
    expect(await gateway.addServer(keyed)).toEqual({ ok: false, error: 'disk full' })
    expect(removeSecret).toHaveBeenCalledWith({ name: 'MCP_GIT_HUB_TOKEN', scope: 'global' })
    locked.mockRestore()
  })

  it('tells why a server did not connect until it does', async () => {
    const { ctx, gateway } = await harness()
    const problem = async (): Promise<string | undefined> => (await gateway.listServers()).rows[0]?.problem
    expect(await problem()).toBe('')
    ctx.emit('mcp/connection', { serverName: 'fetch', status: { state: 'failed', reason: 'key hunter22 refused' } })
    expect(await problem()).toBe('key *** refused')
    ctx.emit('mcp/connection', { serverName: 'fetch', status: { state: 'connected' } })
    expect(await problem()).toBe('')
    const without = await harness(PATCH, false)
    without.ctx.emit('mcp/connection', { serverName: 'fetch', status: { state: 'failed', reason: 'refused' } })
    expect((await without.gateway.listServers()).rows[0]?.problem).toBe('refused')
  })

  it('says which launchers the computer has', async () => {
    expect(await (await harness()).gateway.checkLaunchers()).toEqual({ npx: true, uvx: false })
  })

  it('stores a given description without calling a model', async () => {
    const { gateway, patchPath, sections } = await harness()
    expect(await gateway.describeServer({ id: 'mcp-fetch', description: '  Fetches\n pages. ' })).toEqual({ ok: true, rowId: 'mcp-fetch' })
    expect(await readFile(patchPath, 'utf8')).toContain('description: \'Fetches pages.\'')
    expect(sections[0]!.text()).toContain('- fetch: Fetches pages.')
    expect(await gateway.describeServer({ id: 'nope', description: 'x' })).toMatchObject({ ok: false })
  })

  it('reports that no model is available instead of throwing when asked to write a description', async () => {
    const { gateway } = await harness()
    const result = await gateway.describeServer({ id: 'mcp-fetch' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('no default model')
  })

  it('defaults each installation to the web profile patch under its own home', async () => {
    const homeA = await mkdtemp(join(tmpdir(), 'mcp-home-a-'))
    const homeB = await mkdtemp(join(tmpdir(), 'mcp-home-b-'))
    directories.push(homeA, homeB)
    const pathsFor = async (home: string): Promise<string> => {
      vi.stubEnv('TA_HOME', home)
      const ctx = new Context()
      contexts.push(ctx)
      ctx.provide('tools', { register: vi.fn(() => () => {}), restrict: vi.fn(() => () => {}), schemas: () => [] })
      ctx.provide('systemPrompt', { section: () => () => {} })
      ctx.provide('subprocess', {} as never)
      await ctx.plugin(McpManagerGateway)
      return (await (ctx.get('mcpManager') as McpManagerGateway).listServers()).path
    }
    const a = await pathsFor(homeA)
    const b = await pathsFor(homeB)
    expect(a).toBe(join(homeA, 'profiles', 'web', 'cordis.patch.yml'))
    expect(b).toBe(join(homeB, 'profiles', 'web', 'cordis.patch.yml'))
    expect(a).not.toBe(b)
    expect(taHomePath('profiles', 'web', 'cordis.patch.yml')).toBe(b)
  })
})
