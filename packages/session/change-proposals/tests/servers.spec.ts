import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { ShellExecutor, ShellProcess } from '@eddym06/traceagent-shell'
import { AppStartError, freePort, startApp } from '../src/servers.ts'
import type { AppStart, RunningApp } from '../src/servers.ts'
import { mountShell } from './helpers/shell.ts'

/** An app that listens on the port of its first argument, or of the environment. */
const APP = `import { createServer } from 'node:http'
const [port, note] = process.argv.slice(2)
if (note) console.log(note.replaceAll('_', ' '))
if (port === 'exit') process.exit(3)
const server = createServer((_request, response) => response.end('hello from ' + process.pid))
if (port !== 'silent') server.listen(Number(port ?? process.env.PORT), () => console.log('\\u001b[32mready\\u001b[0m at http://localhost:' + server.address().port + '/'))
setInterval(() => {}, 1000)
`

const ctx = new Context()
let folder: string

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ta-servers-'))
  await writeFile(join(folder, 'app.mjs'), APP)
  await mountShell(ctx)
})

afterAll(async () => {
  await ctx.fiber.dispose()
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function start(command: string, overrides: Partial<AppStart> = {}): Promise<RunningApp> {
  return startApp({
    shell: ctx.shell, command, cwd: folder, sandboxPolicy: undefined, timeoutMs: 25_000, signal: new AbortController().signal, ...overrides,
  })
}

async function failure(work: Promise<RunningApp>): Promise<AppStartError> {
  const error = await work.then(() => undefined, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(AppStartError)
  return error as AppStartError
}

describe('startApp', () => {
  it('starts an app on the port it chose and leaves nothing running', async () => {
    const app = await start('node app.mjs {port}')
    expect(app.origin).toBe(`http://localhost:${String(app.port)}`)
    expect(await (await fetch(app.origin)).text()).toMatch(/^hello from \d+$/)
    await vi.waitFor(() => { expect(app.output()).toBe(`ready at ${app.origin}/`) })
    await app.stop()
    await expect(fetch(app.origin)).rejects.toThrow()
  })

  it('gives the port in the environment too', async () => {
    const app = await start('node app.mjs')
    await app.stop()
    expect(app.port).toBeGreaterThan(0)
  })

  it('follows an app that ignores the port to the address it prints', async () => {
    const own = await freePort()
    const app = await start(`node app.mjs ${String(own)} docs_at_http://localhost:9/`)
    expect(app.port).toBe(own)
    await app.stop()
  })

  it('says what a command that ends printed, and whether its port was taken', async () => {
    const ended = await failure(start('node app.mjs exit Missing_script'))
    expect(ended.message).toMatch(/^`node app\.mjs exit Missing_script` ended with code \d+:\nMissing script/)
    expect(ended.portTaken).toBe(false)
    const other = createServer((_request, response) => { response.end() })
    await new Promise<void>((resolve) => { other.listen(0, resolve) })
    const { port } = other.address() as AddressInfo
    expect((await failure(start(`node app.mjs ${String(port)}`))).portTaken).toBe(true)
    await new Promise((resolve) => { other.close(resolve) })
  })

  it('gives up on an app that never answers', async () => {
    const silent = await failure(start('node app.mjs silent', { timeoutMs: 1_200 }))
    expect(silent.message).toBe('`node app.mjs silent` did not answer within 1 seconds and printed nothing.')
  })

  it('stops with the comparison', async () => {
    const cancel = new AbortController()
    const work = start('node app.mjs silent', { signal: cancel.signal })
    setTimeout(() => { cancel.abort(new Error('called off')) }, 200)
    await expect(work).rejects.toThrow('called off')
    await expect(start('node app.mjs', { signal: cancel.signal })).rejects.toThrow('called off')
  })

  it('does not take another program on the announced port for the app', async () => {
    const other = createServer((_request, response) => { response.end() })
    await new Promise<void>((resolve) => { other.listen(0, resolve) })
    const announced = `starting at http://localhost:${String((other.address() as AddressInfo).port)}`
    const texts = [announced, '\nError: listen EADDRINUSE: address already in use']
    let status = 'running'
    const process = {
      get status() { return status },
      exitCode: null, signal: null, done: Promise.resolve(),
      readOutput: () => ({ delta: texts.shift() ?? '', lossy: false }),
      kill: () => { status = 'killed'; return true },
    } as unknown as ShellProcess
    // The app reports the clash only after its address, and somebody ends it from outside.
    setTimeout(() => { process.kill() }, 1_500)
    const shell = { resolve: (request: unknown) => request, start: () => process } as unknown as ShellExecutor
    const stopped = await failure(start('serve', { shell }))
    expect(stopped.message).toContain('`serve` was stopped:')
    expect(stopped.portTaken).toBe(true)
    await new Promise((resolve) => { other.close(resolve) })
  })
})
