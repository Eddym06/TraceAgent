/** Starts one version of an app in its copy, waits until it answers, and stops it with everything it started. */

import { get } from 'node:http'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import type { ShellExecRequest, ShellExecutor, ShellProcess } from '@eddym06/traceagent-shell'

/** Text in a command that stands for the port TraceAgent chose. */
export const PORT_PLACEHOLDER = '{port}'

/** How one version of the app is started. */
export interface AppStart {
  readonly shell: ShellExecutor
  readonly command: string
  readonly cwd: string
  readonly sandboxPolicy: ShellExecRequest['sandboxPolicy']
  /** Longest wait until the app answers, in milliseconds. */
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

/** A running app. */
export interface RunningApp {
  readonly port: number
  /** Address without a trailing slash. */
  readonly origin: string
  /**
   * The end of what the app printed so far.
   * @returns at most {@link MAX_LINES} lines without terminal codes.
   */
  output(): string
  stop(): Promise<void>
}

/** An app that did not start; the message holds its command and last lines. */
export class AppStartError extends Error {
  override readonly name = 'AppStartError'

  /**
   * @param message - what happened, for the user and the agent.
   * @param portTaken - whether it asked for a port that was in use, so it may start once the other version is gone.
   */
  constructor(message: string, readonly portTaken: boolean) {
    super(message)
  }
}

const MAX_LINES = 25
const POLL_MS = 150
/** Longest wait for a stopped app to end; its folder is removed later when it outlives this. */
const STOP_MS = 8_000
/** How long an app that chose its own port gets to report that the port belongs to somebody else. */
const SETTLE_MS = 500
const LOCAL_ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)/g
const PORT_TAKEN = /EADDRINUSE|address already in use|port \d+ is (?:already )?in use|port \d+ is occupied|already running/i

/**
 * Find a port nobody listens on.
 * @returns the port.
 */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, resolve)
  })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

function originOf(port: number): string {
  return `http://localhost:${String(port)}`
}

/** Whether anything speaks HTTP on a local port, on either address family. */
async function answers(port: number, signal: AbortSignal): Promise<boolean> {
  const ask = (host: string): Promise<boolean> => new Promise((resolve) => {
    // A first request may compile the page, so the wait ends with the caller's deadline and not before.
    const request = get({ host, port, path: '/', signal }, (response) => {
      response.destroy()
      resolve(true)
    })
    request.on('error', () => { resolve(false) })
  })
  return (await Promise.all([ask('127.0.0.1'), ask('::1')])).includes(true)
}

/** Keeps the last lines of a process, which hands out its output only once. */
function followOutput(process: ShellProcess): () => string {
  let kept = ''
  return () => {
    kept = (kept + stripVTControlCharacters(process.readOutput().delta)).slice(-20_000)
    return kept.trim().split(/\r?\n/).slice(-MAX_LINES).join('\n')
  }
}

/**
 * Start an app and wait until it answers.
 * @param start - command, folder, and limits.
 * @returns the running app.
 * @throws {AppStartError} when it ends or stays silent.
 */
export async function startApp(start: AppStart): Promise<RunningApp> {
  const { shell, signal, timeoutMs } = start
  signal.throwIfAborted()
  const assigned = await freePort()
  const command = start.command.replaceAll(PORT_PLACEHOLDER, String(assigned))
  const process = shell.start(shell.resolve({
    command,
    workdir: start.cwd,
    // Tools that open a browser window when they start would open one per version.
    env: { PORT: String(assigned), BROWSER: 'none', FORCE_COLOR: '0' },
    sandboxPolicy: start.sandboxPolicy,
  }))
  const output = followOutput(process)
  const stop = async (): Promise<void> => {
    process.kill()
    await Promise.race([process.done, sleep(STOP_MS, undefined, { ref: false })])
  }
  const deadline = AbortSignal.timeout(timeoutMs)
  const waiting = AbortSignal.any([signal, deadline])
  const failure = (reason: string): AppStartError => {
    const printed = output()
    return new AppStartError(`\`${command}\` ${reason}${printed === '' ? ' and printed nothing.' : `:\n${printed}`}`, PORT_TAKEN.test(printed))
  }
  try {
    for (;;) {
      signal.throwIfAborted()
      // Read before the output, so the last lines of a process that just ended are complete.
      const ended = process.status !== 'running'
      const announced = [...output().matchAll(LOCAL_ADDRESS)].map(match => Number(match[1]))
      if (ended) throw failure(process.exitCode === null ? 'was stopped' : `ended with code ${String(process.exitCode)}`)
      if (await answers(assigned, waiting)) return { port: assigned, origin: originOf(assigned), output, stop }
      // An app may ignore the port it was given; then it is where it says it is, unless another program is there.
      for (const port of new Set(announced)) {
        if (!await answers(port, waiting)) continue
        await sleep(SETTLE_MS)
        if (process.status === 'running' && !PORT_TAKEN.test(output())) return { port, origin: originOf(port), output, stop }
      }
      if (deadline.aborted) throw failure(`did not answer within ${String(Math.round(timeoutMs / 1000))} seconds`)
      await sleep(POLL_MS)
    }
  } catch (error) {
    await stop()
    throw error
  }
}
