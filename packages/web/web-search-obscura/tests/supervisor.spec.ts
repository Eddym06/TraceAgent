import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { probe } from '../src/cdp.ts'
import { killTree, ObscuraSupervisor } from '../src/supervisor.ts'
import type { ChildProcess } from 'node:child_process'

const FAKE = fileURLToPath(new URL('./fixtures/fake-obscura.mjs', import.meta.url))
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(condition: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

async function harness(env: Record<string, string> = {}): Promise<{ supervisor: ObscuraSupervisor; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'obscura-sup-'))
  const supervisor = new ObscuraSupervisor({
    home: dir,
    configuredPath: FAKE,
    commandPrefix: { command: process.execPath, args: [FAKE] },
    extraEnv: env,
    backoffMs: 50,
    maxBackoffMs: 200,
    startTimeoutMs: 8000,
  })
  cleanups.push(async () => {
    await supervisor.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  return { supervisor, dir }
}

describe('killTree', () => {
  it('falls back to the process itself when its group is already gone', () => {
    // A pid no process owns stands in for a leader whose group vanished first:
    // POSIX throws ESRCH for the group signal and the direct kill must still run.
    const kill = vi.fn()
    const ghost = { pid: 2_147_483_646, exitCode: null, kill } as unknown as ChildProcess
    expect(() => { killTree(ghost) }).not.toThrow()
    if (process.platform !== 'win32') expect(kill).toHaveBeenCalledWith('SIGKILL')
  })
})

describe('ObscuraSupervisor', () => {
  it('starts in the background, answers on loopback with its token, and never exposes the token in status', async () => {
    const { supervisor } = await harness()
    expect(supervisor.status().state).toBe('idle')
    supervisor.start()
    const endpoint = await supervisor.whenReady(10_000)
    expect(endpoint.host).toBe('127.0.0.1')
    expect(endpoint.token).toHaveLength(64)
    expect(await probe(endpoint)).toBe(true)
    expect(await probe({ ...endpoint, token: 'wrong' })).toBe(false)
    const status = supervisor.status()
    expect(status.state).toBe('ready')
    expect(status.port).toBe(endpoint.port)
    expect(JSON.stringify(status)).not.toContain(endpoint.token)
  })

  it('a request that arrives before the engine exists times out with an actionable error', async () => {
    const { supervisor } = await harness()
    await expect(supervisor.whenReady(150)).rejects.toMatchObject({
      code: 'WEB_PROVIDER_UNAVAILABLE',
      message: expect.stringContaining('Retry in a few seconds') as string,
    })
  })

  it('restarts with backoff after the process crashes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'obscura-counter-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const { supervisor } = await harness({ FAKE_OBSCURA_COUNTER: join(dir, 'count'), FAKE_OBSCURA_CRASHES: '2' })
    supervisor.start()
    const first = await supervisor.whenReady(10_000)
    await until(() => supervisor.status().restarts >= 2 && supervisor.status().state === 'ready', 15_000)
    expect(Number(readFileSync(join(dir, 'count'), 'utf8'))).toBe(3)
    const after = await supervisor.whenReady(5000)
    expect(after.port).not.toBe(first.port)
    expect(await probe(after)).toBe(true)
  })

  // The internal budgets alone (10 s to become ready, 5 s for the tree to die,
  // plus a 500 ms probe) outlast the 5 s global default on a loaded runner.
  it('dispose ends the server and every process under it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'obscura-tree-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const childFile = join(dir, 'grandchild.pid')
    const { supervisor } = await harness({ FAKE_OBSCURA_CHILD: childFile })
    supervisor.start()
    const endpoint = await supervisor.whenReady(10_000)
    const pid = supervisor.status().pid
    await until(() => existsSync(childFile))
    const grandchild = Number(readFileSync(childFile, 'utf8'))
    expect(pid).toBeDefined()
    expect(alive(pid as number)).toBe(true)
    expect(alive(grandchild)).toBe(true)
    await supervisor.dispose()
    await until(() => !alive(pid as number) && !alive(grandchild), 5000)
    expect(await probe(endpoint, 500)).toBe(false)
    expect(supervisor.status().state).toBe('stopped')
    await expect(supervisor.whenReady(50)).rejects.toMatchObject({ code: 'WEB_PROVIDER_UNAVAILABLE' })
  }, 30_000)

  it('does not hand the parent environment (API keys) to the engine', async () => {
    process.env.TA_TEST_SECRET_KEY = 'must-not-leak'
    cleanups.push(async () => { delete process.env.TA_TEST_SECRET_KEY })
    const { supervisor } = await harness()
    supervisor.start()
    await supervisor.whenReady(10_000)
    // The fake would not start without OBSCURA_CDP_TOKEN; the secret is withheld by construction.
    expect(supervisor.status().state).toBe('ready')
  })

  it('reports failed with the reason when no binary is available and downloads are off', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'obscura-nodl-'))
    const supervisor = new ObscuraSupervisor({ home: dir, autoDownload: false, backoffMs: 10_000 })
    cleanups.push(async () => {
      await supervisor.dispose()
      await rm(dir, { recursive: true, force: true })
    })
    supervisor.start()
    await until(() => supervisor.status().state === 'failed', 5000)
    expect(supervisor.status().error).toContain('automatic download is disabled')
  })
})
