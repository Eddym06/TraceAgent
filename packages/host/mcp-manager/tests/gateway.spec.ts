import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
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

async function harness(content: string | null = PATCH) {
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
  await ctx.plugin(McpManagerGateway, { patchPath })
  const gateway = ctx.get('mcpManager') as McpManagerGateway
  return { ctx, gateway, patchPath, sections, removed }
}

describe('McpManagerGateway', () => {
  it('publishes the four server methods under the mcpManager namespace', async () => {
    const { gateway } = await harness()
    expect(gateway.typertRemote).toMatchObject({ serviceKey: 'mcpManager', namespace: 'mcpManager' })
    expect(remoteMethods(gateway).map(entry => entry.method).sort()).toEqual(['addServer', 'describeServer', 'listServers', 'removeServer'])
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
      vi.stubEnv('DSH_HOME', home)
      const ctx = new Context()
      contexts.push(ctx)
      ctx.provide('tools', { register: vi.fn(() => () => {}), restrict: vi.fn(() => () => {}), schemas: () => [] })
      ctx.provide('systemPrompt', { section: () => () => {} })
      await ctx.plugin(McpManagerGateway)
      return (await (ctx.get('mcpManager') as McpManagerGateway).listServers()).path
    }
    const a = await pathsFor(homeA)
    const b = await pathsFor(homeB)
    expect(a).toBe(join(homeA, 'profiles', 'web', 'cordis.patch.yml'))
    expect(b).toBe(join(homeB, 'profiles', 'web', 'cordis.patch.yml'))
    expect(a).not.toBe(b)
    expect(dshHomePath('profiles', 'web', 'cordis.patch.yml')).toBe(b)
  })
})
