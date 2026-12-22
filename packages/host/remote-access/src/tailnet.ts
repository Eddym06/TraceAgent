/**
 * This machine's place in its tailnet, and the few changes the popup can make
 * to it: sign in, switch account, sign out, connect, and publish this server
 * with `tailscale serve`. The server keeps listening on loopback; `serve` puts a
 * private HTTPS address in front of it that only the tailnet's own devices reach.
 * @module @eddym06/traceagent-host-remote-access
 */

import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessHandle, SubprocessRuntime } from '@eddym06/traceagent-subprocess'
import {
  isDaemonDown, lastLine, parseJson, readAccounts, readServe, readStatus, runTailscale, tailscaleCandidates,
  type ServeEntry, type TailnetFacts, type TailscaleRun, type TailscaleSpec,
} from './tailscale.ts'
import type { TailnetAccount, TailnetPending, TailnetState } from './types.ts'

/** Retained output of a waiting command, enough for the link and the failure line. */
const TAIL_CHARS = 4_000

/** What the installation remembers about its own publication. */
export interface PublishedPort {
  /** Loopback port `serve` was pointed at. */
  readonly port: number
}

/** Facts and effects {@link Tailnet} takes from its owner. */
export interface TailnetHost {
  /** The subprocess provider, absent in a build that cannot run programs. */
  runtime(): SubprocessRuntime | undefined
  /** Loopback port this server is bound to. */
  port(): number
  /** Accept a hostname on `/api` until the returned disposer runs. */
  trust(authority: string): () => void
  /** The publication recorded by an earlier run, if any. */
  published(): PublishedPort | undefined
  /** Record or forget this installation's publication. */
  remember(published: PublishedPort | undefined): Promise<void>
}

/** A command that waits for the person to finish something in a browser. */
interface Waiting {
  readonly action: TailnetPending['action']
  readonly handle: SubprocessHandle
  /** Resolves once the command printed a link or ended. */
  readonly announced: Promise<void>
  url: string | undefined
  /** Set when this object stopped the command itself, so its exit is not a failure. */
  cancelled: boolean
  /** Account to return to when a sign-in is abandoned. */
  readonly restore: string | undefined
  /** Settles after the exit was handled. */
  finished: Promise<void>
}

/** Why a requested change did not happen. */
export type TailnetFailure =
  /** The tailnet needs the person to approve something first; `pending` carries the link. */
  | { readonly code: 'pending' }
  /** Something else already uses the HTTPS port. */
  | { readonly code: 'port-taken' }
  /** Tailscale is not connected, or not there at all. */
  | { readonly code: 'not-ready' }
  /** The CLI refused; `detail` is its own last line. */
  | { readonly code: 'failed'; readonly detail: string }

/** Outcome of a change. */
export type TailnetOutcome = { readonly ok: true } | ({ readonly ok: false } & TailnetFailure)

const OK: TailnetOutcome = { ok: true }

/** One reading: the state the popup shows plus what the changes need to decide. */
interface Reading {
  readonly state: TailnetState
  readonly executable: string | undefined
}

const BLANK: Omit<TailnetState, 'phase'> = { accounts: [], phones: [], httpsReady: false }

/** Owner of the Tailscale side of remote access. */
export class Tailnet {
  private waiting: Waiting | undefined

  /** Reason the last change failed, shown until the next change starts. */
  private failure: string | undefined

  /** Withdraws the `/api` grant for the published name. */
  private grant: { readonly name: string; readonly release: () => void } | undefined

  /** In-flight reading shared by callers that ask while one is running. */
  private reading: Promise<Reading> | undefined

  constructor(
    private readonly host: TailnetHost,
    private readonly spec: TailscaleSpec,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  /**
   * Read the current state and keep the `/api` grant in step with it. A
   * publication this installation made on an earlier port is moved to the
   * current one, which is what keeps a phone working across restarts.
   * @returns what the popup shows.
   */
  async state(): Promise<TailnetState> {
    return (await this.read()).state
  }

  /**
   * The published address, when a phone can open this server over the tailnet.
   * @returns the `https` origin, or `undefined` while nothing is published.
   */
  async address(): Promise<string | undefined> {
    return (await this.read()).state.url
  }

  /**
   * Publish this server on the tailnet.
   * @param replace - take the HTTPS port even when something else holds it.
   * @returns success, or why the person has to act first.
   */
  async publish(replace = false): Promise<TailnetOutcome> {
    await this.cancel()
    this.failure = undefined
    const current = await this.fresh()
    if (current.state.phase === 'published') {
      await this.host.remember({ port: this.host.port() })
      return OK
    }
    if (current.executable === undefined) return { ok: false, code: 'not-ready' }
    if (current.state.phase === 'port-taken') {
      if (!replace) return { ok: false, code: 'port-taken' }
    } else if (current.state.phase !== 'ready') return { ok: false, code: 'not-ready' }
    return this.point()
  }

  /**
   * Remove this installation's publication; another program's is left alone.
   * @returns nothing; a tailnet that cannot be reached keeps no address open to drop.
   */
  async unpublish(): Promise<void> {
    await this.cancel()
    const current = await this.fresh()
    const mine = current.state.phase === 'published'
    if (mine && current.executable !== undefined) {
      await this.run(current.executable, ['serve', `--https=${String(this.spec.httpsPort)}`, 'off'])
    }
    await this.host.remember(undefined)
    this.release()
  }

  /**
   * Start signing in, which also adds a further account beside the current one.
   * @returns success once the command is waiting, or why it could not start.
   */
  async signIn(): Promise<TailnetOutcome> {
    return this.begin('sign-in', ['login'])
  }

  /**
   * Reconnect a signed-in machine that was disconnected.
   * @returns success, or why it could not connect.
   */
  async connect(): Promise<TailnetOutcome> {
    return this.begin('connect', ['up'])
  }

  /**
   * Use another account already signed in on this machine.
   * @param id - account id from the current state.
   * @returns success, or why it could not switch.
   */
  async switchAccount(id: string): Promise<TailnetOutcome> {
    await this.cancel()
    this.failure = undefined
    const current = await this.fresh()
    // The id comes over the wire: only one the CLI just listed reaches it.
    if (current.executable === undefined || !current.state.accounts.some(account => account.id === id)) {
      return { ok: false, code: 'not-ready' }
    }
    return this.settle(await this.run(current.executable, ['switch', id]))
  }

  /**
   * Sign this machine out of the current account.
   * @returns success, or why it could not.
   */
  async signOut(): Promise<TailnetOutcome> {
    await this.cancel()
    this.failure = undefined
    const current = await this.fresh()
    if (current.executable === undefined) return { ok: false, code: 'not-ready' }
    return this.settle(await this.run(current.executable, ['logout']))
  }

  /**
   * Stop waiting on a sign-in or permission, returning to the account that was in use.
   * @returns once the command is gone.
   */
  async cancel(): Promise<void> {
    const waiting = this.waiting
    if (waiting === undefined) return
    waiting.cancelled = true
    waiting.handle.terminate()
    await waiting.finished
  }

  /** Stop any waiting command and withdraw the grant. */
  async dispose(): Promise<void> {
    await this.cancel()
    this.release()
  }

  private release(): void {
    this.grant?.release()
    this.grant = undefined
  }

  private allow(name: string): void {
    if (this.grant?.name === name) return
    this.release()
    this.grant = { name, release: this.host.trust(name) }
  }

  private settle(run: TailscaleRun): TailnetOutcome {
    if (run.code === 0) return OK
    const detail = lastLine(`${run.stdout}\n${run.stderr}`)
    this.failure = detail
    return { ok: false, code: 'failed', detail }
  }

  private run(executable: string, args: readonly string[]): Promise<TailscaleRun> {
    // An executable was only ever resolved through a runtime.
    return runTailscale(this.host.runtime() as SubprocessRuntime, executable, args, this.spec)
  }

  /** Point the HTTPS port at this server and confirm the CLI did it. */
  private async point(): Promise<TailnetOutcome> {
    const port = this.host.port()
    const started = await this.begin('enable-https', [
      'serve', '--bg', `--https=${String(this.spec.httpsPort)}`, `http://127.0.0.1:${String(port)}`,
    ])
    if (!started.ok) return started
    // A command that is still running is waiting for the person to allow HTTPS.
    if (this.waiting !== undefined) {
      await this.host.remember({ port })
      return { ok: false, code: 'pending' }
    }
    await this.host.remember({ port })
    const after = await this.fresh()
    if (after.state.phase === 'published') return OK
    return { ok: false, code: 'failed', detail: 'serve did not publish this server' }
  }

  /** Run a command that may wait for the person; resolve once it shows a link or ends. */
  private async begin(action: Waiting['action'], args: readonly string[]): Promise<TailnetOutcome> {
    await this.cancel()
    this.failure = undefined
    const current = await this.fresh()
    const runtime = this.host.runtime()
    if (runtime === undefined || current.executable === undefined) return { ok: false, code: 'not-ready' }
    const handle = runtime.spawn({
      argv: [current.executable, ...args],
      cwd: process.cwd(),
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      graceMs: this.spec.graceMs,
      ...hostBinaryContainment(),
    })
    const { promise: announced, resolve: announce } = Promise.withResolvers<void>()
    const waiting: Waiting = {
      action,
      handle,
      announced,
      url: undefined,
      cancelled: false,
      restore: action === 'sign-in' ? current.state.accounts.find(account => account.current)?.id : undefined,
      finished: Promise.resolve(),
    }
    let tail = ''
    const scan = (chunk: Buffer | string): void => {
      tail = (tail + String(chunk)).slice(-TAIL_CHARS)
      // The link is complete once something follows it on the stream.
      const match = this.spec.authUrl.exec(tail)
      if (match === null || !/\s/u.test(tail.slice(match.index + match[0].length))) return
      waiting.url = match[0]
      announce()
    }
    handle.stdout?.on('data', scan)
    handle.stderr?.on('data', scan)
    this.waiting = waiting
    const expiry = setTimeout(() => { handle.terminate() }, this.spec.pendingTimeoutMs)
    waiting.finished = handle.done.then(
      outcome => this.ended(waiting, current.executable as string, outcome.exitCode, lastLine(tail)),
      (error: unknown) => this.ended(waiting, current.executable as string, null, String(error)),
    ).finally(() => {
      clearTimeout(expiry)
      announce()
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      announced,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, this.spec.urlTimeoutMs) }),
    ])
    clearTimeout(timer)
    return this.begun()
  }

  /** A command that ended while it was being started has already recorded why. */
  private begun(): TailnetOutcome {
    return this.failure === undefined ? OK : { ok: false, code: 'failed', detail: this.failure }
  }

  private async ended(waiting: Waiting, executable: string, code: number | null, detail: string): Promise<void> {
    this.waiting = undefined
    if (code === 0) return
    if (!waiting.cancelled) this.failure = detail === '' ? 'the Tailscale command stopped before finishing' : detail
    // `login` leaves the current account the moment it starts.
    if (waiting.restore !== undefined) await this.run(executable, ['switch', waiting.restore])
  }

  private read(): Promise<Reading> {
    this.reading ??= this.inspect().finally(() => { this.reading = undefined })
    return this.reading
  }

  /** A reading that started after the caller's own change. */
  private async fresh(): Promise<Reading> {
    await this.reading
    return this.read()
  }

  private async resolve(runtime: SubprocessRuntime): Promise<string | undefined> {
    for (const candidate of tailscaleCandidates(this.spec.command, this.platform, this.env)) {
      try {
        return await runtime.resolveExecutable(candidate)
      } catch {
        // This candidate is not installed; the next one may be.
      }
    }
    return undefined
  }

  private without(phase: TailnetState['phase'], executable?: string, extra: Partial<TailnetState> = {}): Reading {
    this.release()
    const pending = this.pendingState('')
    return {
      executable,
      state: {
        ...BLANK, phase, ...extra,
        ...pending === undefined ? {} : { pending },
        ...this.failure === undefined ? {} : { error: this.failure },
      },
    }
  }

  private pendingState(daemonUrl: string): TailnetPending | undefined {
    const waiting = this.waiting
    if (waiting === undefined) return undefined
    const url = waiting.url ?? (daemonUrl === '' ? undefined : daemonUrl)
    return { action: waiting.action, ...url === undefined ? {} : { url } }
  }

  private async inspect(): Promise<Reading> {
    const runtime = this.host.runtime()
    if (runtime === undefined) return this.without('unavailable')
    const executable = await this.resolve(runtime)
    if (executable === undefined) return this.without('not-installed')
    let status: TailscaleRun
    try {
      status = await runTailscale(runtime, executable, ['status', '--json'], this.spec)
    } catch (error) {
      return this.without('error', executable, { error: error instanceof Error ? error.message : String(error) })
    }
    const output = `${status.stderr}\n${status.stdout}`
    const facts = readStatus(parseJson(status.stdout))
    if (facts === undefined) {
      return isDaemonDown(output)
        ? this.without('not-running', executable)
        : this.without('error', executable, { error: lastLine(output) })
    }
    const accounts = readAccounts(parseJson((await this.run(executable, ['switch', '--list', '--json'])).stdout))
    return this.judge(executable, facts, accounts)
  }

  private async judge(executable: string, facts: TailnetFacts, accounts: TailnetAccount[]): Promise<Reading> {
    const pending = this.pendingState(facts.authUrl)
    const base: Omit<TailnetState, 'phase'> = {
      accounts,
      phones: facts.phones,
      httpsReady: facts.httpsReady,
      ...facts.login === '' ? {} : { account: { login: facts.login, tailnet: facts.tailnet } },
      ...facts.dnsName === '' ? {} : { device: facts.dnsName },
      ...pending === undefined ? {} : { pending },
      ...this.failure === undefined ? {} : { error: this.failure },
    }
    if (facts.phase !== 'ready') {
      this.release()
      return { executable, state: { ...base, phase: facts.phase } }
    }
    const port = this.spec.httpsPort
    let serve = await this.serving(executable, facts.dnsName)
    const mine = this.host.published()?.port
    if (serve.kind === 'loopback' && serve.port !== this.host.port() && serve.port === mine) {
      await this.run(executable, ['serve', '--bg', `--https=${String(port)}`, `http://127.0.0.1:${String(this.host.port())}`])
      serve = await this.serving(executable, facts.dnsName)
      await this.host.remember({ port: this.host.port() })
    }
    if (serve.kind === 'loopback' && serve.port === this.host.port()) {
      this.allow(facts.dnsName)
      const url = `https://${facts.dnsName}${port === 443 ? '' : `:${String(port)}`}`
      return { executable, state: { ...base, phase: 'published', url } }
    }
    this.release()
    return { executable, state: { ...base, phase: serve.kind === 'free' ? 'ready' : 'port-taken' } }
  }

  private async serving(executable: string, dnsName: string): Promise<ServeEntry> {
    const run = await this.run(executable, ['serve', 'status', '--json'])
    // An empty configuration prints `{}`; a CLI without one prints nothing.
    return readServe(parseJson(run.stdout), dnsName, this.spec.httpsPort)
  }
}
