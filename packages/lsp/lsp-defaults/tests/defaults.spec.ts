import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import Lsp, { LspProviderId } from '@eddym06/traceagent-lsp'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import * as Defaults from '../src/index.ts'

describe('the default language servers', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lsp-defaults-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('resolves the packaged TypeScript server through its manifest', () => {
    const server = Defaults.bundledTypeScriptServer()
    expect(server?.command).toBe(process.execPath)
    expect(server?.args?.at(-1)).toBe('--stdio')
    expect(server?.extensionToLanguage['.ts']).toBe('typescript')
    expect(server?.extensionToLanguage['.tsx']).toBe('typescriptreact')
  })

  it('omits the packaged server when its install cannot be read', async () => {
    expect(Defaults.bundledTypeScriptServer(() => { throw new Error('missing') })).toBeUndefined()

    const noBin = join(root, 'no-bin.json')
    await writeFile(noBin, '{}\n')
    expect(Defaults.bundledTypeScriptServer(() => noBin)).toBeUndefined()

    const missingCli = join(root, 'missing.json')
    await writeFile(missingCli, JSON.stringify({ bin: { 'typescript-language-server': 'missing.mjs' } }))
    expect(Defaults.bundledTypeScriptServer(() => missingCli)).toBeUndefined()

    const cli = join(root, 'cli.mjs')
    await writeFile(cli, '')
    const stringBin = join(root, 'string-bin.json')
    await writeFile(stringBin, JSON.stringify({ bin: 'cli.mjs' }))
    expect(Defaults.bundledTypeScriptServer(() => stringBin)?.args?.[0]).toBe(cli)
  })

  it('adds only the optional servers whose executable resolves', async () => {
    const bundled = { command: 'node', extensionToLanguage: { '.ts': 'typescript' } }
    await expect(Defaults.resolveServers(undefined, async () => false)).resolves.toEqual({})
    await expect(Defaults.resolveServers(bundled, async () => false)).resolves.toEqual({ typescript: bundled })
    const every = await Defaults.resolveServers(bundled, async () => true)
    expect(Object.keys(every)).toEqual(['typescript', 'python', 'c'])
    expect(every.python?.command).toBe('pyright-langserver')
    expect(every.c?.extensionToLanguage['.cpp']).toBe('cpp')
  })

  it('classifies an executable lookup by its outcome', async () => {
    await expect(Defaults.commandResolves(async () => '/usr/bin/tool')).resolves.toBe(true)
    await expect(Defaults.commandResolves(async () => { throw new Error('missing') })).resolves.toBe(false)
  })

  it('mounts a provider for the packaged server', async () => {
    const ctx = new Context()
    await ctx.plugin(Lsp)
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: process.cwd() })
    await ctx.plugin(Defaults)

    // A routed extension reaches the provider, which then rejects the missing source
    // instead of reporting that no provider handles the file.
    const failure = await ctx.lsp.query({
      operation: 'hover',
      filePath: join(root, 'absent.ts'),
      position: { line: 0, character: 0 },
      workspaceRoot: process.cwd(),
    }).then(() => undefined, (error: unknown) => error as { code?: string })
    expect(failure?.code).not.toBe('LSP_UNAVAILABLE')
  })

  it('omits a server another provider already handles', async () => {
    const ctx = new Context()
    const warnings: string[] = []
    ctx.logger.warn = (message: string) => { warnings.push(message) }
    await ctx.plugin(Lsp)
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(LocalFileSystem, { cwd: process.cwd() })
    ctx.lsp.registerProvider({
      id: LspProviderId('deployment-typescript'),
      extensionToLanguage: { '.ts': 'typescript' },
      query: async () => { throw new Error('unused') },
    })

    await ctx.plugin(Defaults)

    expect(warnings.some(message => message.includes('typescript language server is unavailable'))).toBe(true)
  })
})
