/**
 * MCP client bridge plugin: connects to an external MCP server and registers
 * its tools on `ctx.tools` under server-qualified public names
 * (`mcp__<serverName>__<rawName>`). Each plugin instance connects to one MCP
 * server; load multiple instances in `cordis.yml` for multiple servers.
 *
 * Namespace plugin (named exports, no default export). Lifecycle is
 * effect-scoped: disposal disconnects from the server, unregisters all tools,
 * and releases the `serverName` namespace reservation. HMR hot-swaps by
 * disposing the old instance and creating a new one; identical `serverName`
 * reproduces identical public tool names.
 *
 * @module @eddym06/traceagent-mcp-client
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { scopeOf } from '@eddym06/traceagent-scope'
import { MAX_TIMER_DELAY_MS } from '@eddym06/traceagent-timeout'
import { RECONNECT_DEFAULTS, resolveReconnectPolicy, startConnection } from './connection.ts'
import type { ReconnectConfig } from './connection.ts'
// Side-effect type import: declaration-merges `ctx.tools` onto Context.
import type {} from '@eddym06/traceagent-tools'

export type { McpResult } from './tools.ts'
export type { McpConnectionStatus, ReconnectConfig, ResolvedReconnectPolicy } from './connection.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mcp-client'

/** Services required by this plugin. */
export const inject = ['tools']

/** Default timeout for individual MCP tool calls (ms). */
const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60_000

/** Default time for the server to answer the first request (ms), the MCP SDK's own. */
const DEFAULT_CONNECT_TIMEOUT_MS = 60_000

/** Valid `serverName`, kept below the public tool-name budget. */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/**
 * Live `serverName` reservations per registration scope. Agent-scoped MCP
 * servers may reuse a namespace in another Agent, while global instances and
 * duplicates inside one Agent remain mutually exclusive.
 */
const activeServerNames = new WeakMap<object, Set<string>>()

// ---- Config ----

/**
 * How a server asks for the user's agreement through its own protocol: a
 * sensitive call answers with an error, and the caller repeats it with one
 * argument set once the user has agreed. With this set, the model neither sees
 * nor can send that argument; the plugin asks the user and repeats the call.
 */
export interface ConfirmationConfig {
  /** Boolean argument that says the user agreed. */
  argument: string
  /** `error.code` of the JSON error that asks for it; `error.message` is the question shown. */
  errorCode: string
  /** Heading of the question. */
  header: string
  /** Label of the answer that allows the call. */
  allow: string
  /** Label of the answer that refuses it. */
  refuse: string
}

/**
 * When plugin activation completes relative to the first connection:
 * `background` returns at once and the server's tools appear as soon as it has
 * connected, so a slow server never delays startup; `blocking` waits for the
 * connection and the initial tool discovery.
 */
export type StartupMode = 'background' | 'blocking'

/** Config for connecting to an MCP server via a spawned child process over stdio. */
export interface StdioConfig {
  /** Selects child-process stdio transport. */
  transport: 'stdio'
  /**
   * Stable local namespace for this server's model-facing tool names
   * (`mcp__<serverName>__<rawName>`). Must match `[A-Za-z0-9_-]{1,32}` and be
   * unique across live mcp-client instances.
   */
  serverName: string
  /** Executable used to start the server. */
  command: string
  /** Arguments passed directly, without shell interpolation. */
  args: string[]
  /** Extra env vars merged on top of scrubbed ambient env; `[EnvyLock:NAME]` stands for a shared value of the vault. */
  env: Record<string, string>
  /** Working directory for the child process. */
  cwd: string
  /** Per-tool-call timeout in milliseconds. */
  toolCallTimeoutMs: number
  /** Time for the server to answer the first request, in milliseconds; longer for one that waits for a sign-in. */
  connectTimeoutMs: number
  /** Fail plugin activation when the initial connection or tool synchronization fails. */
  failOnStartupError: boolean
  /**
   * Whether activation waits for the first connection. Omission means `blocking`
   * when `failOnStartupError` is set (it needs the outcome) and `background` otherwise.
   */
  startup?: StartupMode
  /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
  reconnect?: ReconnectConfig
  /** The server's own way to ask for the user's agreement; omission passes its tools on unchanged. */
  confirmation?: ConfirmationConfig
}

/** Config for connecting to an MCP server over Streamable HTTP (SSE). */
export interface StreamableHttpConfig {
  /** Selects Streamable HTTP transport. */
  transport: 'streamable-http'
  /**
   * Stable local namespace for this server's model-facing tool names
   * (`mcp__<serverName>__<rawName>`). Must match `[A-Za-z0-9_-]{1,32}` and be
   * unique across live mcp-client instances.
   */
  serverName: string
  /** MCP endpoint URL. */
  url: string
  /** Additional headers attached to MCP requests; `[EnvyLock:NAME]` stands for a shared value of the vault. */
  headers: Record<string, string>
  /** Per-tool-call timeout in milliseconds. */
  toolCallTimeoutMs: number
  /** Time for the server to answer the first request, in milliseconds; longer for one that waits for a sign-in. */
  connectTimeoutMs: number
  /** Fail plugin activation when the initial connection or tool synchronization fails. */
  failOnStartupError: boolean
  /**
   * Whether activation waits for the first connection. Omission means `blocking`
   * when `failOnStartupError` is set (it needs the outcome) and `background` otherwise.
   */
  startup?: StartupMode
  /** Automatic reconnect policy after a lost connection; omission uses the defaults. */
  reconnect?: ReconnectConfig
  /** The server's own way to ask for the user's agreement; omission passes its tools on unchanged. */
  confirmation?: ConfirmationConfig
}

/** Configuration for one stdio or Streamable HTTP MCP server. */
export type Config = StdioConfig | StreamableHttpConfig

type StdioConfigInput = Omit<StdioConfig, 'args' | 'env' | 'cwd' | 'toolCallTimeoutMs' | 'connectTimeoutMs' | 'failOnStartupError'>
  & Partial<Pick<StdioConfig, 'args' | 'env' | 'cwd' | 'toolCallTimeoutMs' | 'connectTimeoutMs' | 'failOnStartupError'>>
type StreamableHttpConfigInput = Omit<StreamableHttpConfig, 'headers' | 'toolCallTimeoutMs' | 'connectTimeoutMs' | 'failOnStartupError'>
  & Partial<Pick<StreamableHttpConfig, 'headers' | 'toolCallTimeoutMs' | 'connectTimeoutMs' | 'failOnStartupError'>>
/** Configuration as written, with the fields that have a default left out at will. */
export type ConfigInput = StdioConfigInput | StreamableHttpConfigInput

const Reconnect: z<ReconnectConfig> = z.object({
  enabled: z.boolean().default(RECONNECT_DEFAULTS.enabled),
  initialDelayMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(RECONNECT_DEFAULTS.initialDelayMs),
  maxDelayMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(RECONNECT_DEFAULTS.maxDelayMs),
  maxAttempts: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(RECONNECT_DEFAULTS.maxAttempts),
})

const Confirmation: z<ConfirmationConfig | undefined> = z.object({
  argument: z.string().required(),
  errorCode: z.string().required(),
  header: z.string().required(),
  allow: z.string().required(),
  refuse: z.string().required(),
}).default(undefined as unknown as ConfirmationConfig)

const Startup: z<StartupMode | undefined> = z.union([z.const('background'), z.const('blocking')])

const ConnectTimeoutMs = z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_CONNECT_TIMEOUT_MS)

export const Config = z.union([
  z.object({
    transport: z.const('stdio'),
    serverName: z.string().required().pattern(SERVER_NAME_PATTERN),
    command: z.string().required(),
    args: z.array(String).default([]),
    env: z.dict(String).default({}),
    cwd: z.string().default(''),
    toolCallTimeoutMs: z.number().default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
    connectTimeoutMs: ConnectTimeoutMs,
    failOnStartupError: z.boolean().default(false),
    startup: Startup,
    reconnect: Reconnect,
    confirmation: Confirmation,
  }),
  z.object({
    transport: z.const('streamable-http'),
    serverName: z.string().required().pattern(SERVER_NAME_PATTERN),
    url: z.string().required(),
    headers: z.dict(String).default({}),
    toolCallTimeoutMs: z.number().default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
    connectTimeoutMs: ConnectTimeoutMs,
    failOnStartupError: z.boolean().default(false),
    startup: Startup,
    reconnect: Reconnect,
    confirmation: Confirmation,
  }),
]) as unknown as z<ConfigInput, Config>

/**
 * The one explicit resolve step from raw startup settings to the mode the
 * plugin runs. A server whose startup failure must fail the plugin has to be
 * awaited, so asking for both is a contradiction rejected at load.
 *
 * @param config - the fields that decide the mode.
 * @returns the startup mode to run.
 * @throws when `failOnStartupError` is combined with an explicit `background` startup.
 */
export function resolveStartup(config: Pick<Config, 'serverName' | 'startup' | 'failOnStartupError'>): StartupMode {
  if (config.startup === 'background' && config.failOnStartupError) {
    throw new Error(`mcp-client(${config.serverName}): failOnStartupError needs startup "blocking"; a background start has no outcome to fail on`)
  }
  return config.startup ?? (config.failOnStartupError ? 'blocking' : 'background')
}

// ---- Plugin apply ----

/**
 * Connect one MCP server and publish its tool generations. In `blocking`
 * startup the initial generation is published before activation; in
 * `background` startup activation returns at once and tools register when the
 * server has connected.
 * This entry remains explicitly `async`: Cordis treats a prototype-bearing
 * ordinary function as a constructor, whose returned Promise is not startup work.
 * @param ctx - plugin context carrying the tool registry.
 * @param config - resolved transport and server namespace configuration.
 * @returns startup readiness: after the first connection settles when blocking, immediately otherwise.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  // Fail loud at load: reconnect misconfiguration (including programmatic
  // construction that bypassed Schemastery) rejects THIS instance before any
  // effect registers.
  const reconnect = resolveReconnectPolicy(config.reconnect, `mcp-client(${config.serverName}): reconnect`)
  const startup = resolveStartup(config)

  // Reserve the namespace next: a duplicate `serverName` fails THIS instance
  // at load with an actionable error and leaves the earlier instance intact.
  ctx.effect(() => {
    const owner = scopeOf(ctx) ?? ctx.root
    let names = activeServerNames.get(owner)
    if (!names) {
      names = new Set()
      activeServerNames.set(owner, names)
    }
    if (names.has(config.serverName)) {
      throw new Error(
        `mcp-client: serverName "${config.serverName}" is already in use by another mcp-client instance — pick a unique serverName in cordis.yml`,
      )
    }
    names.add(config.serverName)
    return () => void names.delete(config.serverName)
  }, 'mcp-client.serverName')

  // The supervisor owns the client/transport generations, the reconnect
  // loop, and the live tool registrations; disposal stops reconnection,
  // quiesces in-flight work, and unregisters the current generation.
  const connection = startConnection(ctx, config, reconnect)

  ctx.effect(() => {
    return () => connection.dispose()
  }, 'mcp-client.connection')

  // A background start leaves the supervisor to connect on its own: a failed
  // attempt is logged and retried per the reconnect policy, and the tools
  // register through the same path a reconnect uses.
  if (startup === 'background') return

  // Block plugin activation on the initial connection + tool discovery so
  // Cordis consumers observe the tools immediately after the fiber activates.
  // When failOnStartupError is true, a failed initial attempt rejects the
  // fiber (Cordis rolls it back); otherwise the error is logged and the
  // supervisor enters its reconnect loop.
  const outcome = await connection.ready
  if (outcome.error !== undefined && config.failOnStartupError) {
    throw new Error(`mcp-client(${config.serverName}): initial connection or tool synchronization failed`, { cause: outcome.error })
  }
}
