/**
 * Keeps one Obscura server alive for the lifetime of the TraceAgent process. `start()`
 * returns immediately; a background loop finds or downloads the pinned binary, spawns
 * `obscura serve` on a free loopback port with a random bearer token, waits for it to answer,
 * and respawns it with exponential backoff whenever it dies. `dispose()` ends the process
 * tree (taskkill /T on Windows) and stops the loop. Searches call {@link ObscuraSupervisor.whenReady}.
 * @module @eddym06/traceagent-web-search-obscura/supervisor
 */

import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebError } from '@eddym06/traceagent-web'
import { probe } from './cdp.ts'
import type { ObscuraEndpoint } from './cdp.ts'
import { ensureObscura } from './install.ts'
import type { EnsuredBinary, ReleaseSpec } from './install.ts'

/** Lifecycle state, safe to show in a status line. */
export type SupervisorState = 'idle' | 'downloading' | 'starting' | 'ready' | 'backoff' | 'failed' | 'stopped'

/** Read-only snapshot for status surfaces. Never contains the token. */
export interface SupervisorStatus {
  readonly state: SupervisorState
  readonly version: string | undefined
  readonly port: number | undefined
  readonly pid: number | undefined
  readonly restarts: number
  readonly error: string | undefined
}

/** Supervisor inputs. */
export interface SupervisorOptions {
  /** Harness home (`~/.ta` / `$TA_HOME`). */
  readonly home: string
  readonly configuredPath?: string
  readonly release?: ReleaseSpec
  /** Download when the binary is missing. Default true. */
  readonly autoDownload?: boolean
  /** Arguments placed before `serve` (tests run a fake through `node fake.js`). */
  readonly commandPrefix?: { readonly command: string; readonly args: readonly string[] }
  /** Extra `serve` flags (for example `--stealth`). */
  readonly extraArgs?: readonly string[]
  /** Time to wait for the server to publish its address and answer. Default 20 s. */
  readonly startTimeoutMs?: number
  /** First restart delay. Default 500 ms; doubles to {@link maxBackoffMs}. */
  readonly backoffMs?: number
  readonly maxBackoffMs?: number
  /** A run this long resets the backoff. Default 30 s. */
  readonly stableAfterMs?: number
  /** Extra environment for the child (tests only; the token cannot be overridden). */
  readonly extraEnv?: Readonly<Record<string, string>>
  /** Diagnostics sink. */
  readonly log?: (line: string) => void
}

/** Environment variables Obscura may inherit; everything else (API keys included) is withheld. */
const INHERITED_ENV = [
  'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
]

/**
 * Kill a child and everything under it.
 * @param child - child process whose tree is stopped.
 * @param sync - whether to wait for the process tree to exit.
 */
export function killTree(child: ChildProcess, sync = false): void {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') {
    const args = ['/pid', String(child.pid), '/T', '/F']
    if (sync) spawnSync('taskkill', args, { stdio: 'ignore', windowsHide: true })
    else spawn('taskkill', args, { stdio: 'ignore', windowsHide: true })
  } else {
    // The child leads its own group (see the `detached` spawn option), because
    // signalling the pid alone leaves the engine's browser children orphaned.
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // No such group means the leader already exited; the direct kill still
      // covers a child spawned without a group.
      child.kill('SIGKILL')
    }
  }
}

/** The managed Obscura server. */
export class ObscuraSupervisor {
  private state: SupervisorState = 'idle'
  private version: string | undefined
  private endpoint: ObscuraEndpoint | undefined
  private child: ChildProcess | undefined
  private restarts = 0
  private lastError: string | undefined
  private stopped = false
  private started = false
  private readonly waiters = new Set<{ resolve: (e: ObscuraEndpoint) => void; reject: (e: Error) => void }>()
  private readonly stop = new AbortController()
  private wake: (() => void) | undefined
  private readonly onProcessExit = (): void => { if (this.child !== undefined) killTree(this.child, true) }

  private readonly options: SupervisorOptions

  constructor(options: SupervisorOptions) {
    this.options = options
  }

  /** Begin the background loop. Idempotent; never throws and never blocks the caller. */
  start(): void {
    if (this.started || this.stopped) return
    this.started = true
    process.once('exit', this.onProcessExit)
    void this.loop()
  }

  /**
   * Current status snapshot.
   * @returns the current status.
   */
  status(): SupervisorStatus {
    return {
      state: this.state,
      version: this.version,
      port: this.endpoint?.port,
      pid: this.child?.pid,
      restarts: this.restarts,
      error: this.lastError,
    }
  }

  /**
   * Resolve with the endpoint once the server is ready, waiting up to `timeoutMs`.
   * @throws {@link WebError} `WEB_PROVIDER_UNAVAILABLE` with the current state and last error when it never becomes ready.
   * @param timeoutMs - longest time to wait, in milliseconds.
   * @param signal - aborts the work when signalled.
   * @returns resolves with the running endpoint.
   */
  whenReady(timeoutMs: number, signal?: AbortSignal): Promise<ObscuraEndpoint> {
    if (this.state === 'ready' && this.endpoint !== undefined) return Promise.resolve(this.endpoint)
    if (this.stopped) return Promise.reject(new WebError('the Obscura web-search engine is stopped', 'WEB_PROVIDER_UNAVAILABLE'))
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: (endpoint: ObscuraEndpoint): void => { cleanup(); resolve(endpoint) },
        reject: (error: Error): void => { cleanup(); reject(error) },
      }
      const timer = setTimeout(() => { waiter.reject(this.unavailable(timeoutMs)) }, timeoutMs)
      const onAbort = (): void => { waiter.reject(new WebError('web request aborted', 'WEB_ABORTED')) }
      const cleanup = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.waiters.delete(waiter)
      }
      if (signal?.aborted === true) { onAbort(); return }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.add(waiter)
    })
  }

  /** Tell the supervisor the current process misbehaved (connection refused); it is restarted. */
  reportUnhealthy(): void {
    if (this.child !== undefined) killTree(this.child)
  }

  /** Stop the loop and end the server and every process under it. Safe to call twice. */
  async dispose(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.state = 'stopped'
    this.stop.abort()
    process.removeListener('exit', this.onProcessExit)
    const child = this.child
    if (child !== undefined) {
      const exited = new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve()
        else child.once('exit', () => { resolve() })
      })
      killTree(child)
      await Promise.race([exited, new Promise<void>(resolve => setTimeout(resolve, 3000))])
    }
    this.endpoint = undefined
    this.wake?.()
    for (const waiter of [...this.waiters]) waiter.reject(new WebError('the Obscura web-search engine is stopped', 'WEB_PROVIDER_UNAVAILABLE'))
  }

  private isStopped(): boolean {
    return this.stopped
  }

  private unavailable(timeoutMs: number): WebError {
    const status = this.status()
    const detail = status.error === undefined ? '' : ` Last error: ${status.error}.`
    const hint = status.state === 'downloading'
      ? 'The search engine is still downloading its pinned Obscura binary (first run only).'
      : status.state === 'failed'
        ? 'The search engine could not start; it retries automatically.'
        : 'The search engine is still starting.'
    return new WebError(
      `Web search is not ready after ${String(timeoutMs)} ms (state: ${status.state}). ${hint}${detail} Retry in a few seconds; if it keeps failing, check the network connection or set web-search-obscura.executablePath.`,
      'WEB_PROVIDER_UNAVAILABLE',
    )
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      this.wake = () => { clearTimeout(timer); resolve() }
    })
  }

  private async loop(): Promise<void> {
    const base = this.options.backoffMs ?? 500
    const max = this.options.maxBackoffMs ?? 30_000
    let delay = base
    while (!this.isStopped()) {
      const began = Date.now()
      try {
        const binary = await this.locate()
        if (this.isStopped()) return
        await this.runOnce(binary)
      } catch (error: unknown) {
        this.state = 'failed'
        this.lastError = error instanceof Error ? error.message : String(error)
        this.options.log?.(`obscura: ${this.lastError}`)
        if (error instanceof WebError && error.message.includes('SHA-256')) {
          // A digest mismatch is not transient; keep the failure visible and retry slowly.
          delay = max
        }
      }
      if (this.isStopped()) return
      this.endpoint = undefined
      if (this.state !== 'failed') this.state = 'backoff'
      if (Date.now() - began >= (this.options.stableAfterMs ?? 30_000)) delay = base
      this.restarts += 1
      await this.sleep(delay)
      delay = Math.min(delay * 2, max)
    }
  }

  private async locate(): Promise<EnsuredBinary> {
    this.state = 'starting'
    return ensureObscura({
      home: this.options.home,
      ...this.options.release === undefined ? {} : { release: this.options.release },
      ...this.options.configuredPath === undefined ? {} : { configuredPath: this.options.configuredPath },
      ...this.options.autoDownload === false ? { noDownload: true } : {},
      signal: this.stop.signal,
      onProgress: (stage) => { if (stage === 'downloading') this.state = 'downloading' },
    })
  }

  private async runOnce(binary: EnsuredBinary): Promise<void> {
    this.version = binary.version
    this.state = 'starting'
    const dir = await mkdtemp(join(tmpdir(), 'ta-obscura-'))
    const readyFile = join(dir, 'ready.json')
    const token = randomBytes(32).toString('hex')
    const env: NodeJS.ProcessEnv = { OBSCURA_CDP_TOKEN: token }
    for (const key of INHERITED_ENV) {
      const value = process.env[key]
      if (value !== undefined) env[key] = value
    }
    Object.assign(env, this.options.extraEnv, { OBSCURA_CDP_TOKEN: token })
    const prefix = this.options.commandPrefix
    const command = prefix?.command ?? binary.path
    const args = [
      ...prefix?.args ?? [],
      'serve', '--host', '127.0.0.1', '--port', '0', '--ready-file', readyFile, '--quiet',
      ...this.options.extraArgs ?? [],
    ]
    const child = spawn(command, args, {
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      // POSIX: lead a new process group so terminate the whole engine tree;
      // Windows has no groups here and taskkill /T already walks the tree.
      detached: process.platform !== 'win32',
    })
    this.child = child
    let tail = ''
    child.stderr.on('data', (chunk: Buffer) => { tail = (tail + chunk.toString('utf8')).slice(-1000) })
    const exited = new Promise<number | null>((resolve) => {
      child.once('error', (error) => { tail += error.message; resolve(null) })
      child.once('exit', (code) => { resolve(code) })
    })
    const began = Date.now()
    try {
      const address = await Promise.race([
        this.awaitAddress(readyFile, this.options.startTimeoutMs ?? 20_000),
        exited.then(() => undefined),
      ])
      if (address === undefined) throw new Error(`Obscura exited during startup${tail.length > 0 ? `: ${tail.trim().slice(-300)}` : ''}`)
      const endpoint: ObscuraEndpoint = { host: address.host, port: address.port, token }
      if (!await probe(endpoint, 3000)) throw new Error('Obscura started but did not answer on its loopback port')
      if (this.isStopped()) return
      this.endpoint = endpoint
      this.state = 'ready'
      this.lastError = undefined
      this.options.log?.(`obscura: ready on 127.0.0.1:${String(endpoint.port)} (pid ${String(child.pid)})`)
      for (const waiter of [...this.waiters]) waiter.resolve(endpoint)
      const code = await exited
      if (!this.isStopped()) {
        this.lastError = `the Obscura process exited (code ${String(code)}) after ${Math.round((Date.now() - began) / 1000).toString()} s${tail.length > 0 ? `: ${tail.trim().slice(-200)}` : ''}`
        this.options.log?.(`obscura: ${this.lastError}`)
      }
    } finally {
      killTree(child)
      this.child = undefined
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async awaitAddress(file: string, timeoutMs: number): Promise<{ host: string; port: number } | undefined> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline && !this.isStopped()) {
      try {
        const parsed = JSON.parse(await readFile(file, 'utf8')) as { host?: unknown; port?: unknown }
        if (typeof parsed.port === 'number' && parsed.port > 0) {
          // The server must only ever be bound to loopback; refuse anything else.
          const host = typeof parsed.host === 'string' ? parsed.host : '127.0.0.1'
          if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') throw new Error(`Obscura bound ${host}, expected loopback`)
          return { host: host === 'localhost' ? '127.0.0.1' : host, port: parsed.port }
        }
      } catch (error: unknown) {
        if (error instanceof Error && error.message.startsWith('Obscura bound')) throw error
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`Obscura did not publish its address within ${String(timeoutMs)} ms`)
  }
}
