import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import Lsp from '@eddym06/traceagent-lsp'
import type { LspProviderQuery, LspQueryResult } from '@eddym06/traceagent-lsp'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { spawnSubprocess } from '@eddym06/traceagent-subprocess-local/src/spawn.ts'
import { scrubbedParentEnv } from '@eddym06/traceagent-subprocess'
import { MAX_TIMER_DELAY_MS } from '@eddym06/traceagent-timeout'
import * as LspLocal from '@eddym06/traceagent-lsp-stdio'
import { LspInstance, readHostSource } from '@eddym06/traceagent-lsp-stdio'
import type { InstanceSpec } from '@eddym06/traceagent-lsp-stdio/src/instance.ts'
import { publishedDiagnosticsFor, sameDocumentUri, usesPushDiagnostics } from '@eddym06/traceagent-lsp-stdio/src/translate.ts'

const fixtureServer = fileURLToPath(new URL('./fixture-server.ts', import.meta.url))

let root: string
let ws: string
let ctx: Context
let fs: LocalFileSystem
const live: LspInstance[] = []

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'lsp-push-')))
  ws = join(root, 'ws')
  await mkdir(ws)
  await writeFile(join(ws, 'a.ts'), 'const n: number = "texto"\n')
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: root })
  fs = ctx.fs as LocalFileSystem
})

afterEach(async () => {
  const instances = live.splice(0)
  const ownedContext = ctx
  const directory = root
  for (const instance of instances) await instance.dispose()
  await ownedContext.fiber.dispose()
  await rm(directory, { recursive: true, force: true })
})

const aUri = (): string => pathToFileURL(join(ws, 'a.ts')).href

/** One LSP diagnostic as a server would publish it. */
function wireDiagnostic(message: string, severity = 1): Record<string, unknown> {
  return { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, severity, message, source: 'ts', code: 2322 }
}

function makeInstance(env: Record<string, string>, overrides: Partial<InstanceSpec> = {}): LspInstance {
  const instance = new LspInstance({
    command: process.execPath,
    args: [fixtureServer],
    cwd: ws,
    workspaceUri: pathToFileURL(ws).href,
    env: { ...scrubbedParentEnv(), ...env },
    configuration: null,
    initializationOptions: null,
    maxMessageBytes: 16_000_000,
    maxStderrBytes: 100_000,
    shutdownTimeoutMs: 200,
    killGraceMs: 200,
    pushDiagnosticsQuietMs: 150,
    pushDiagnosticsTimeoutMs: 1_500,
    ...overrides,
  }, spawnSubprocess)
  live.push(instance)
  return instance
}

async function diagnose(instance: LspInstance, signal?: AbortSignal): Promise<LspQueryResult> {
  const workspace = { target: await fs.resolve(ws), canonicalPath: ws, fileUrl: pathToFileURL(ws).href }
  const source = await readHostSource(fs, 'a.ts', workspace, 4_000_000)
  const request: LspProviderQuery = { operation: 'getDiagnostics', filePath: 'a.ts', workspaceRoot: ws, languageId: 'typescript' }
  return instance.query(request, source, signal)
}

const publish = (steps: unknown[]): Record<string, string> => ({ LSP_FAKE_PUBLISH: JSON.stringify(steps) })

describe('getDiagnostics without diagnosticProvider (push fallback)', () => {
  it('returns the single publication for the opened document', async () => {
    const instance = makeInstance(publish([{ delayMs: 10, diagnostics: [wireDiagnostic("Type 'string' is not assignable to type 'number'."), wireDiagnostic("'n' is declared but its value is never read.", 4)] }]))
    await expect(diagnose(instance)).resolves.toEqual({
      kind: 'diagnostics',
      diagnostics: [
        { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, severity: 'error', message: "Type 'string' is not assignable to type 'number'.", source: 'ts', code: '2322' },
        { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, severity: 'hint', message: "'n' is declared but its value is never read.", source: 'ts', code: '2322' },
      ],
    })
  })

  it('returns the last publication after the quiet window when the server publishes twice', async () => {
    const instance = makeInstance(publish([
      { delayMs: 10, diagnostics: [] },
      { delayMs: 80, diagnostics: [wireDiagnostic('semantic problem')] },
    ]))
    const result = await diagnose(instance)
    expect(result).toMatchObject({ kind: 'diagnostics', diagnostics: [{ message: 'semantic problem' }] })
  })

  it('treats a second publication inside the quiet window as the final one even when it is empty', async () => {
    const instance = makeInstance(publish([
      { delayMs: 10, diagnostics: [wireDiagnostic('stale')] },
      { delayMs: 60, diagnostics: [] },
    ]))
    await expect(diagnose(instance)).resolves.toEqual({ kind: 'diagnostics', diagnostics: [] })
  })

  it('returns an empty list, not an error, when nothing is published before the total budget', async () => {
    const instance = makeInstance({}, { pushDiagnosticsTimeoutMs: 300 })
    const started = Date.now()
    await expect(diagnose(instance)).resolves.toEqual({ kind: 'diagnostics', diagnostics: [] })
    expect(Date.now() - started).toBeGreaterThanOrEqual(250)
    expect(instance.dead).toBe(false)
  })

  it('ignores publications for other documents', async () => {
    const other = pathToFileURL(join(ws, 'b.ts')).href
    const instance = makeInstance(publish([
      { delayMs: 10, uri: other, diagnostics: [wireDiagnostic('belongs to b.ts')] },
      { delayMs: 20, diagnostics: [wireDiagnostic('belongs to a.ts')] },
    ]))
    const result = await diagnose(instance)
    expect(result).toMatchObject({ kind: 'diagnostics', diagnostics: [{ message: 'belongs to a.ts' }] })
  })

  it('returns an empty list when only another document is published', async () => {
    const other = pathToFileURL(join(ws, 'b.ts')).href
    const instance = makeInstance(publish([{ delayMs: 10, uri: other, diagnostics: [wireDiagnostic('belongs to b.ts')] }]), { pushDiagnosticsTimeoutMs: 400 })
    await expect(diagnose(instance)).resolves.toEqual({ kind: 'diagnostics', diagnostics: [] })
  })

  it('ignores malformed publications and unrelated notifications', async () => {
    const instance = makeInstance({
      LSP_FAKE_ON_OPEN: 'notification',
      ...publish([
        { delayMs: 5, diagnostics: 'not-an-array' },
        { delayMs: 10, diagnostics: [wireDiagnostic('well formed')] },
      ]),
    })
    const result = await diagnose(instance)
    expect(result).toMatchObject({ kind: 'diagnostics', diagnostics: [{ message: 'well formed' }] })
  })

  it('rejects with the abort reason during the wait and keeps the instance alive', async () => {
    const opened = join(root, 'opened')
    const instance = makeInstance({ LSP_FAKE_OPEN_MARKER: opened }, { pushDiagnosticsTimeoutMs: 5_000 })
    const controller = new AbortController()
    const outcome = diagnose(instance, controller.signal).then(() => undefined, (error: unknown) => error)
    // Abort only once the server has the document: an abort during the handshake tears the instance down.
    await expect.poll(() => existsSync(opened), { timeout: 4_000 }).toBe(true)
    controller.abort(new Error('give-up'))
    const failure = await outcome
    expect(() => { throw failure }).toThrow(/give-up/)
    expect(instance.dead).toBe(false)
  })

  it('fails when the server exits during the wait', async () => {
    const instance = makeInstance(publish([{ delayMs: 50, exit: true }]), { pushDiagnosticsTimeoutMs: 5_000 })
    await expect(diagnose(instance)).rejects.toThrow(/language server exited/)
    expect(instance.dead).toBe(true)
    // A later query on the dead instance fails immediately through the already-failed subscription.
    await expect(diagnose(instance)).rejects.toThrow(/language server exited|disposed/)
  })

  it('reports a non-array publication list from a hostile server as an empty answer', async () => {
    const instance = makeInstance(publish([{ delayMs: 10 }]), { pushDiagnosticsTimeoutMs: 300 })
    await expect(diagnose(instance)).resolves.toEqual({ kind: 'diagnostics', diagnostics: [] })
  })
})

describe('getDiagnostics with diagnosticProvider (pull)', () => {
  it('keeps using textDocument/diagnostic and ignores publications', async () => {
    const instance = makeInstance({
      LSP_FAKE_CAPS: JSON.stringify({ diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } }),
      LSP_FAKE_DIAG: JSON.stringify({ kind: 'full', items: [wireDiagnostic('pulled')] }),
      ...publish([{ delayMs: 10, diagnostics: [wireDiagnostic('pushed')] }]),
    })
    await expect(diagnose(instance)).resolves.toMatchObject({ kind: 'diagnostics', diagnostics: [{ message: 'pulled' }] })
  })
})

describe('push-diagnostics translation helpers', () => {
  it('selects the push path only for getDiagnostics without diagnosticProvider', () => {
    expect(usesPushDiagnostics({}, 'getDiagnostics')).toBe(true)
    expect(usesPushDiagnostics({ diagnosticProvider: false }, 'getDiagnostics')).toBe(true)
    expect(usesPushDiagnostics({ diagnosticProvider: true }, 'getDiagnostics')).toBe(false)
    expect(usesPushDiagnostics({}, 'hover')).toBe(false)
  })

  it('compares URIs across percent-encoding and drive-letter case only', () => {
    expect(sameDocumentUri('file:///C:/dir/a.ts', 'file:///c%3A/dir/a.ts')).toBe(true)
    expect(sameDocumentUri('file:///c:/dir/a.ts', 'file:///c:/dir/b.ts')).toBe(false)
    expect(sameDocumentUri('file:///home/u/A.ts', 'file:///home/u/a.ts')).toBe(false)
    expect(sameDocumentUri('not a uri', 'not a uri')).toBe(true)
    expect(sameDocumentUri('not a uri', 'file:///a.ts')).toBe(false)
    expect(sameDocumentUri('file:///bad%zz', 'file:///bad%zz')).toBe(true)
  })

  it('reads a publication only for the requested document', () => {
    const items = [wireDiagnostic('x')]
    expect(publishedDiagnosticsFor({ uri: aUri(), diagnostics: items }, aUri())).toEqual(items)
    expect(publishedDiagnosticsFor({ uri: 'file:///other.ts', diagnostics: items }, aUri())).toBeUndefined()
    expect(publishedDiagnosticsFor({ uri: 3, diagnostics: items }, aUri())).toBeUndefined()
    expect(publishedDiagnosticsFor({ uri: aUri() }, aUri())).toBeUndefined()
    expect(publishedDiagnosticsFor(null, aUri())).toBeUndefined()
    expect(publishedDiagnosticsFor('text', aUri())).toBeUndefined()
  })
})

describe('push-diagnostics provider configuration', () => {
  async function mountProvider(servers: Record<string, LspLocal.LspLocalServerConfig>): Promise<Context> {
    const context = new Context()
    await context.plugin(Lsp)
    await context.plugin(LocalSubprocessRuntime)
    await context.plugin(LocalFileSystem, { cwd: process.cwd() })
    await context.plugin(LspLocal, { servers })
    return context
  }

  it('answers getDiagnostics through the provider with the configured windows', async () => {
    const context = await mountProvider({
      fake: {
        command: process.execPath,
        args: [fixtureServer],
        env: publish([{ delayMs: 10, diagnostics: [wireDiagnostic('through provider')] }]),
        extensionToLanguage: { '.ts': 'typescript' },
        pushDiagnosticsQuietMs: 100,
        pushDiagnosticsTimeoutMs: 1_000,
      },
    })
    try {
      await expect(context.lsp.query({ operation: 'getDiagnostics', filePath: 'a.ts', workspaceRoot: ws }))
        .resolves.toMatchObject({ kind: 'diagnostics', diagnostics: [{ message: 'through provider' }] })
    } finally {
      await context.fiber.dispose()
    }
  })

  it.each(['pushDiagnosticsQuietMs', 'pushDiagnosticsTimeoutMs'] as const)('rejects %s outside the Node timer range at load', async (name) => {
    for (const value of [0, MAX_TIMER_DELAY_MS + 1]) {
      const context = new Context()
      await context.plugin(Lsp)
      await context.plugin(LocalSubprocessRuntime)
      await context.plugin(LocalFileSystem, { cwd: process.cwd() })
      await expect(context.plugin(LspLocal, {
        servers: { bad: { command: process.execPath, args: ['-e', ''], extensionToLanguage: { '.ts': 'typescript' }, [name]: value } },
      })).rejects.toThrow(new RegExp(`servers\\.bad\\.${name}`))
      await context.fiber.dispose()
    }
  })
})
