/** Wire types of the `mcpManager` Remote: the MCP rows of the profile patch file. */

/** Transport of one MCP server row, as `@eddym06/traceagent-mcp-client` accepts it. */
export type McpTransport = 'stdio' | 'streamable-http'

/** One MCP server row read from the profile patch file. */
export interface McpServerRow {
  /** Loader entry id of the row (`mcp-<serverName>` for rows this package adds). */
  id: string
  /** Namespace of the server's tools (`mcp__<serverName>__<tool>`). */
  serverName: string
  /** Declared transport; empty when the row leaves the mcp-client default. */
  transport: string
  /** Executable of a stdio server; empty for HTTP. */
  command: string
  /** Arguments of a stdio server, in order. */
  args: string[]
  /** Endpoint of a streamable-http server; empty for stdio. */
  url: string
  /** Names of the environment variables the row sets; values are never read out. */
  envKeys: string[]
  /** Names of the EnvyLock values the row uses. */
  secretNames: string[]
  /** Guidance telling the model when to use this server; empty when unwritten. */
  description: string
  /** Why the last connection attempt failed; empty when it did not or none has ended. */
  problem: string
  /** Live count of registered `mcp__<serverName>__*` tools; 0 when not connected. */
  toolCount: number
  /** Estimated tokens the server's registered tool definitions cost every request (characters / 4); 0 when not connected. */
  toolTokens: number
}

/** Point-in-time list of the profile's MCP rows. */
export interface McpManagerSnapshot {
  /** Absolute path of the patch file the rows were read from. */
  path: string
  /** MCP rows in file order. */
  rows: McpServerRow[]
}

/** Input of `mcpManager/addServer`. */
export interface McpAddInput {
  /** Namespace of the new server's tools: 1-32 characters of `[A-Za-z0-9_-]`. */
  serverName: string
  /** Transport of the new server. */
  transport: McpTransport
  /** Guidance for the model; when empty a background pass writes one once tools sync. */
  description?: string
  /** Executable; required for stdio. */
  command?: string
  /** Arguments; stdio only. */
  args?: string[]
  /** Endpoint; required for streamable-http. */
  url?: string
  /** Environment variables of a stdio server. `{{KEY}}` stands for the {@link McpSecretInput} of that key. */
  env?: Record<string, string>
  /** Request headers of a streamable-http server. `{{KEY}}` stands for the {@link McpSecretInput} of that key. */
  headers?: Record<string, string>
  /** Values to keep in the EnvyLock vault; the patch file gets their names only. */
  secrets?: McpSecretInput[]
  /** Whether the user signs in on a web page while the server connects, which gives them time to do it. */
  signIn?: boolean
}

/** One private value of a new server. */
export interface McpSecretInput {
  /** Key that `env` or `headers` refer to: an upper-case identifier. */
  key: string
  /** Short title shown among the stored values in Settings. */
  label: string
  /** The value itself. */
  value: string
}

/** Which programs that start MCP servers this computer has. */
export interface McpLaunchers {
  /** Node.js package runner. */
  npx: boolean
  /** Python package runner. */
  uvx: boolean
}

/** Outcome of a mutating call: a failure is data, so the UI shows the reason inline. */
export interface McpActionResult {
  /** Whether the call changed the file. */
  ok: boolean
  /** Failure reason when `ok` is false. */
  error?: string
  /** Loader entry id the call acted on. */
  rowId?: string
  /** Whether a background pass will write the description once the server connects. */
  describing?: boolean
}

/** Input of `mcpManager/describeServer`. */
export interface McpDescribeInput {
  /** Loader entry id of the row. */
  id: string
  /** Text to store; when omitted the model writes one from the server's tools. */
  description?: string
}

/** Input of `mcpManager/removeServer`. */
export interface McpRemoveInput {
  /** Loader entry id of the row. */
  id: string
}
