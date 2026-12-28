/** Pure rules between a catalog entry, what the user typed, and the server it becomes. */

import type { McpAddInput, McpLaunchers, McpServerRow } from '@eddym06/traceagent-api-remotes/client'
import type { Connector, ConnectorField } from './catalog.ts'

/** Program that signs in to a web service on its own page and passes the calls on. */
const SIGN_IN_BRIDGE = 'mcp-remote'

/** What the user has to bring to connect. */
export type ConnectorAccess = 'none' | 'account' | 'key' | 'data'

/** Where a connector stands. */
export type ConnectorState = 'available' | 'connecting' | 'connected' | 'failed'

/**
 * Tell what a connector asks the user for.
 * @param connector - catalog entry.
 * @returns the kind of access.
 */
export function accessOf(connector: Connector): ConnectorAccess {
  if (connector.launch.kind === 'account') return 'account'
  if (connector.fields === undefined) return 'none'
  return connector.keyPage === undefined ? 'data' : 'key'
}

/**
 * Tell where a connector stands from its configured server.
 * @param row - the server row, absent when it was never connected.
 * @returns the state to show.
 */
export function stateOf(row: McpServerRow | undefined): ConnectorState {
  if (row === undefined) return 'available'
  if (row.toolCount > 0) return 'connected'
  return row.problem === '' ? 'connecting' : 'failed'
}

/**
 * Find the program a connector needs and this computer lacks.
 * @param connector - catalog entry.
 * @param launchers - programs found; undefined while unknown, which reports nothing.
 * @returns the missing program, if any.
 */
export function missingLauncher(connector: Connector, launchers: McpLaunchers | undefined): keyof McpLaunchers | undefined {
  const { launch } = connector
  if (launch.kind === 'remote' || launchers === undefined) return undefined
  const needed = launch.kind === 'account' ? 'npx' : launch.command
  return launchers[needed] ? undefined : needed
}

/**
 * Whether every required field has a value.
 * @param fields - the connector's fields.
 * @param values - typed values by field key.
 * @returns whether the user can connect.
 */
export function complete(fields: readonly ConnectorField[], values: Readonly<Record<string, string>>): boolean {
  return fields.every(field => field.optional === true || (values[field.key] ?? '').trim() !== '')
}

/**
 * Build the server request of a connector. Private values travel apart from
 * the settings, which only refer to them.
 * @param connector - catalog entry.
 * @param values - typed values by field key.
 * @param copy - localized texts the server keeps.
 * @param copy.description - tells the agent when to use the server.
 * @param copy.label - title of a stored private value.
 * @returns the request for `mcpManager/addServer`.
 */
export function connectInput(
  connector: Connector,
  values: Readonly<Record<string, string>>,
  copy: { readonly description: string; readonly label: (field: ConnectorField) => string },
): McpAddInput {
  const typed = (connector.fields ?? []).flatMap((field) => {
    const value = (values[field.key] ?? '').trim()
    return value === '' ? [] : [{ field, value }]
  })
  const secrets = typed.filter(({ field }) => field.secret)
    .map(({ field, value }) => ({ key: field.key, label: copy.label(field), value }))
  const base = { serverName: connector.id, description: copy.description, secrets }
  const { launch } = connector
  switch (launch.kind) {
    case 'account':
      return { ...base, transport: 'stdio', command: 'npx', args: ['-y', SIGN_IN_BRIDGE, launch.url], signIn: true }
    case 'remote':
      return { ...base, transport: 'streamable-http', url: launch.url, headers: { ...launch.headers } }
    case 'program': {
      const env = Object.fromEntries(typed.map(({ field, value }) => [field.key, field.secret ? `{{${field.key}}}` : value]))
      return { ...base, transport: 'stdio', command: launch.command, args: [...launch.args], env: { ...launch.env, ...env } }
    }
  }
}

/** Text without case or accents, for matching. */
function plain(text: string): string {
  return text.normalize('NFD').replaceAll(/\p{Diacritic}/gu, '').toLowerCase()
}

/**
 * Whether every word of a query appears in one of the texts.
 * @param query - what the user typed.
 * @param texts - texts of one connector.
 * @returns whether it matches; an empty query matches everything.
 */
export function matches(query: string, texts: readonly string[]): boolean {
  const haystack = plain(texts.join(' '))
  return plain(query).split(/\s+/).every(word => haystack.includes(word))
}
