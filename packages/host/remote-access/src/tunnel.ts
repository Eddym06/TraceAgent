/**
 * The public tunnel this installation can open for a phone on another network:
 * one managed child process that prints a public origin. The child is the whole
 * lifetime of the public path — stopping it closes that path, and the
 * subprocess provider terminates it with this process, so a crash never leaves
 * an exposed server behind.
 * @module @eddym06/traceagent-host-remote-access
 */

import z from '@eddym06/schemastery'
import { hostBinaryContainment } from '@eddym06/traceagent-subprocess'
import type { SubprocessHandle, SubprocessRuntime } from '@eddym06/traceagent-subprocess'

/** Retained output characters kept for diagnostics after a failed start. */
const TAIL_CHARS = 4_000

/** Default tunnel command: Cloudflare's quick tunnel, which needs no account. */
const DEFAULT_COMMAND = 'cloudflared'

/** Default arguments; `{port}` is replaced with the port this server is bound to. */
const DEFAULT_ARGS: readonly string[] = ['tunnel', '--url', 'http://127.0.0.1:{port}', '--no-autoupdate']

/**
 * Default public-origin pattern: the quick-tunnel hostname shape. A deployment
 * that runs another tunnel names its own pattern instead of matching whichever
 * URL happens to appear in the child's diagnostics.
 */
const DEFAULT_ORIGIN_PATTERN = String.raw`https://[a-z0-9-]+\.trycloudflare\.com`

/** Default deadline for the child to print its origin. */
const DEFAULT_START_TIMEOUT_MS = 30_000

/** Default termination grace handed to the subprocess provider. */
const DEFAULT_GRACE_MS = 5_000

/** Deployment-chosen tunnel launch, as it appears in cordis.yml. */
export interface TunnelConfig {
  /** Executable that opens the public path: a bare PATH name or an absolute path. Default: `cloudflared`. */
  command?: string
  /** Arguments after the command; `{port}` becomes the port this server is bound to. */
  args?: string[]
  /** Pattern of the public origin in the child's output; its first match is the origin. */
  urlPattern?: string
  /** Deadline in milliseconds for the child to print its origin. Default: 30000. */
  startTimeoutMs?: number
  /** Termination grace in milliseconds. Default: 5000. */
  graceMs?: number
}

/** Schema for {@link TunnelConfig}; the one place its defaults are written down. */
export const TunnelConfigSchema: z<TunnelConfig> = z.object({
  command: z.string().default(DEFAULT_COMMAND),
  args: z.array(String).default([...DEFAULT_ARGS]),
  urlPattern: z.string().default(DEFAULT_ORIGIN_PATTERN),
  startTimeoutMs: z.natural().min(1).default(DEFAULT_START_TIMEOUT_MS),
  graceMs: z.natural().min(1).default(DEFAULT_GRACE_MS),
})

/** A fully resolved launch: every default applied, the port substituted. */
export interface TunnelSpec {
  /** Executable and arguments, `argv[0]` being the program. */
  readonly argv: readonly string[]
  /** Compiled origin pattern from {@link TunnelConfig.urlPattern}. */
  readonly originPattern: RegExp
  /** Deadline for the child to print its origin. */
  readonly startTimeoutMs: number
  /** Termination grace handed to the subprocess provider. */
  readonly graceMs: number
}

/**
 * Resolve one tunnel launch from deployment config and the bound port.
 * @param config - the tunnel settings, possibly empty.
 * @param port - the local port the public path forwards to.
 * @returns the complete launch request.
 */
export function resolveTunnelSpec(config: TunnelConfig, port: number): TunnelSpec {
  const resolved = TunnelConfigSchema(config) as Required<TunnelConfig>
  return {
    argv: [
      resolved.command,
      ...resolved.args.map(argument => argument.replaceAll('{port}', String(port))),
    ],
    originPattern: new RegExp(resolved.urlPattern, 'u'),
    startTimeoutMs: resolved.startTimeoutMs,
    graceMs: resolved.graceMs,
  }
}

/**
 * Refuse a tunnel configuration this deployment could never start, at load
 * instead of the moment someone turns the tunnel on.
 * @param config - the tunnel settings, possibly empty.
 * @throws when the origin pattern does not compile.
 */
export function assertTunnelConfig(config: TunnelConfig): void {
  const resolved = TunnelConfigSchema(config) as Required<TunnelConfig>
  try {
    new RegExp(resolved.urlPattern, 'u')
  } catch {
    throw new Error(
      `remote-access: tunnel urlPattern ${JSON.stringify(resolved.urlPattern)} is not a valid regular expression`,
    )
  }
}

/** Bounded tail of the child's output, kept for the reason a start failed. */
class OutputTail {
  private text = ''

  /** @param chunk - one decoded output chunk, in arrival order. */
  push(chunk: string): void {
    this.text = (this.text + chunk).slice(-TAIL_CHARS)
  }

  /** Whole retained text; the origin pattern is matched against it. */
  get value(): string {
    return this.text
  }

  /** Last non-empty line, which is what a failure reports. */
  lastLine(): string {
    const lines = this.text.split(/\r?\n/u).map(line => line.trim()).filter(line => line !== '')
    return lines.at(-1) ?? ''
  }
}

/**
 * Wait for the child to print its public origin.
 *
 * Both pipes stay attached after settlement: a tunnel keeps logging, and
 * dropping the listeners would fill the pipe and block it.
 */
function waitForOrigin(handle: SubprocessHandle, spec: TunnelSpec, tail: OutputTail): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      settle(() => { reject(new Error(`printed no public address within ${String(spec.startTimeoutMs)} ms`)) })
    }, spec.startTimeoutMs)
    function settle(complete: () => void): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      complete()
    }
    const scan = (chunk: Buffer | string): void => {
      tail.push(String(chunk))
      if (settled) return
      const match = spec.originPattern.exec(tail.value)
      if (match === null) return
      settle(() => { resolve(match[0]) })
    }
    handle.stdout?.on('data', scan)
    handle.stderr?.on('data', scan)
    void handle.done.then(
      (outcome) => {
        const reason = tail.lastLine()
        settle(() => {
          reject(new Error(`exited with code ${String(outcome.exitCode)}${reason === '' ? '' : `: ${reason}`}`))
        })
      },
      (error: unknown) => {
        settle(() => { reject(error instanceof Error ? error : new Error(String(error))) })
      },
    )
  })
}

/** One live public path. */
export class TunnelProcess {
  private constructor(
    private readonly handle: SubprocessHandle,
    /** Public origin the child published, without a trailing slash. */
    readonly origin: string,
    private readonly tail: OutputTail,
  ) {}

  /**
   * Start the configured tunnel and wait until it publishes its origin.
   * @param runtime - the subprocess provider that owns the managed range.
   * @param spec - the resolved launch.
   * @returns the running tunnel, already reachable in principle.
   * @throws when the executable is missing, the child exits first, or no origin appears in time.
   */
  static async start(runtime: SubprocessRuntime, spec: TunnelSpec): Promise<TunnelProcess> {
    const program = spec.argv[0] ?? ''
    const executable = await runtime.resolveExecutable(program)
    const handle = runtime.spawn({
      argv: [executable, ...spec.argv.slice(1)],
      cwd: process.cwd(),
      stdio: {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      },
      graceMs: spec.graceMs,
      ...hostBinaryContainment(),
    })
    const tail = new OutputTail()
    try {
      const origin = await waitForOrigin(handle, spec, tail)
      return new TunnelProcess(handle, origin.replace(/\/+$/u, ''), tail)
    } catch (error) {
      handle.terminate()
      throw error
    }
  }

  /** Resolves when the child is gone for any reason; never rejects. */
  get exited(): Promise<unknown> {
    return this.handle.done.catch(() => undefined)
  }

  /** Last non-empty output line, for the state an operator reads after a failure. */
  get log(): string {
    return this.tail.lastLine()
  }

  /**
   * Close the public path and wait for the managed range to empty.
   * @returns nothing; a provider that can no longer observe the range is not an error here.
   */
  async stop(): Promise<void> {
    this.handle.terminate()
    try {
      await this.handle.waitForExit()
    } catch {
      // The provider lost sight of the range, so quiescence is unknowable; the
      // termination request above is everything left to send.
    }
  }
}
