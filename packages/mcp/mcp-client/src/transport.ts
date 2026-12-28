/**
 * Transport factory: creates the appropriate MCP transport based on the
 * plugin's resolved config. Stdio spawns a child process (with credential
 * scrubbing); Streamable HTTP connects to a URL.
 *
 * @module
 */

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Context } from '@eddym06/cordis'
// Type-only: declaration-merges `envylock` onto Context.
import type {} from '@eddym06/traceagent-envylock'
import { scrubbedParentEnv } from '@eddym06/traceagent-subprocess'
import type { Config } from './index.ts'

/**
 * The subprocess seam's scrubbed parent env (credential-shaped and stale
 * `TA_*` names dropped), plus the spec's explicit env. The MCP SDK owns the
 * actual spawn, so this transport shares the scrub definition rather than the
 * spawn path.
 */
function buildChildEnv(extra: Record<string, string>): Record<string, string> {
  return { ...scrubbedParentEnv(), ...extra }
}

/** Text that names a value of the EnvyLock vault. */
const VAULT_LABEL = /\[EnvyLock:[^\]\n]+\]/

/** Replace the vault labels among the values of one map. */
async function fillValues(ctx: Context, values: Record<string, string>): Promise<Record<string, string>> {
  const filled: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!VAULT_LABEL.test(value)) {
      filled[key] = value
      continue
    }
    const vault = ctx.get('envylock')
    if (vault === undefined) throw new Error(`${key} names an EnvyLock value, but this composition has no EnvyLock vault`)
    filled[key] = await vault.fillShared(value)
  }
  return filled
}

/**
 * Put the values of the EnvyLock vault where `env` or `headers` name them, as
 * in `[EnvyLock:GITHUB_TOKEN]`. Read again for each connection, so a replaced
 * key applies on the next one.
 * @param ctx - context whose `envylock` service holds the values.
 * @param config - resolved plugin config.
 * @returns a config for {@link createTransport} that must not be logged.
 * @throws when a named value is not stored or no vault is mounted.
 */
export async function fillSecrets(ctx: Context, config: Config): Promise<Config> {
  return config.transport === 'stdio'
    ? { ...config, env: await fillValues(ctx, config.env) }
    : { ...config, headers: await fillValues(ctx, config.headers) }
}

/**
 * Create an MCP transport from the resolved plugin config.
 *
 * @param config - Resolved plugin config discriminated on `transport`.
 * @returns A connected-ready MCP Transport (stdio or Streamable HTTP).
 */
export function createTransport(config: Config): Transport {
  switch (config.transport) {
    case 'stdio':
      return new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: buildChildEnv(config.env),
        cwd: config.cwd,
      })
    case 'streamable-http':
      // The MCP SDK's StreamableHTTPClientTransport has optional callback
      // properties typed without `| undefined` (exactOptionalPropertyTypes
      // mismatch with the Transport interface); the SDK constructed the
      // object, so the cast records only that widening.
      return new StreamableHTTPClientTransport(
        new URL(config.url),
        { requestInit: { headers: config.headers } },
      ) as Transport
  }
}
