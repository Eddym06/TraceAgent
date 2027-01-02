/**
 * Line-oriented reader and editor for the MCP rows of a profile
 * `cordis.patch.yml`. The file is user-owned: comments, `!!js` expressions,
 * and every non-MCP row must survive an edit byte for byte, so rows are
 * located and spliced as text instead of parsed and re-serialized.
 */

import type { McpServerRow } from './types.ts'

/** Module name identifying an MCP row. */
export const MCP_CLIENT_MODULE = '@eddym06/traceagent-mcp-client'

/** Valid `serverName`, matching the mcp-client plugin's own pattern. */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/** Longest description the manager stores, in characters. */
export const MAX_DESCRIPTION_LENGTH = 1400

const ROW_ID = /^(\s*)- id:\s*([A-Za-z0-9_-]+)\s*$/
const MODULE_NAME = /^\s*name:\s*['"]?@eddym06\/traceagent-mcp-client['"]?\s*$/
const NEXT_ROW = /^\s*-(?:\s*id:|\s*insert:)/
const INSERT_WRAPPER = /^\s*-\s*insert:\s*$/
const KEY_VALUE = /^(\s*)([A-Za-z0-9_.-]+):\s*(.*)$/
const LIST_ITEM = /^\s*-\s?(.*)$/
const VAULT_LABEL = /\[EnvyLock:([A-Z0-9_]+)\]/g
const MAP_KEY = /^[A-Za-z0-9_-]+$/
const EMPTY_LIST = /^\s*\[\s*\]\s*$/

/** Location of one row block: `[start, end)` line indexes. */
interface RowSpan {
  start: number
  end: number
  id: string
}

/** Undo YAML scalar quoting for the forms the manager writes and users commonly type. */
function unquote(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('\'') && value.endsWith('\'')) {
    return value.slice(1, -1).replaceAll('\'\'', '\'')
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string
    } catch {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * Single-quote one scalar, the only quoting the manager writes.
 * @param value - the raw scalar text.
 * @returns the quoted YAML scalar.
 */
export function yamlString(value: string): string {
  return `'${value.replaceAll('\'', '\'\'')}'`
}

/**
 * Collapse whitespace so a description stays a one-line scalar within the length cap.
 * @param value - the raw description.
 * @returns the cleaned description.
 */
export function cleanDescription(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION_LENGTH)
}

/** One line by index; an index outside the file reads as an empty line. */
function at(lines: readonly string[], index: number): string {
  return lines[index] ?? ''
}

/** Split file text into lines, tolerating CRLF. */
function linesOf(text: string): string[] {
  return text.split(/\r?\n/)
}

/** Indentation width of one line. */
function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

/** Whether a line carries no YAML content. */
function isBlankOrComment(line: string): boolean {
  const trimmed = line.trim()
  return trimmed === '' || trimmed.startsWith('#')
}

/** Find every MCP row block: a `- id:` whose next content line is the mcp-client `name:`. */
function locateRows(lines: readonly string[]): RowSpan[] {
  const spans: RowSpan[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const idMatch = ROW_ID.exec(at(lines, i))
    if (idMatch === null) continue
    let isMcp = false
    for (let j = i + 1; j <= i + 6 && j < lines.length; j += 1) {
      const line = at(lines, j)
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) continue
      isMcp = MODULE_NAME.test(line)
      break
    }
    if (!isMcp) continue
    const startIndent = (idMatch[1] ?? '').length
    let end = lines.length
    for (let k = i + 1; k < lines.length; k += 1) {
      if (NEXT_ROW.test(at(lines, k)) && indentOf(at(lines, k)) <= startIndent) {
        end = k
        break
      }
    }
    // Blank and comment lines after the last key introduce the next row, not this one.
    while (end > i + 1 && isBlankOrComment(at(lines, end - 1))) end -= 1
    spans.push({ start: i, end, id: (idMatch[2] ?? '') })
  }
  return spans
}

/** Read one row block into its public fields (`problem`, `toolCount`, and `toolTokens` are filled by the caller). */
function readRow(block: readonly string[], id: string): McpServerRow {
  const row: McpServerRow = {
    id, serverName: id, transport: '', command: '', args: [], url: '', envKeys: [], secretNames: [], description: '', problem: '', toolCount: 0, toolTokens: 0,
  }
  row.secretNames = [...new Set([...block.join('\n').matchAll(VAULT_LABEL)].map(match => match[1] ?? ''))]
  let inArgs = false
  let inEnv = false
  let envIndent = -1
  for (const line of block) {
    const pair = KEY_VALUE.exec(line)
    if (pair === null) {
      if (inArgs) {
        const item = LIST_ITEM.exec(line)
        if (item === null) inArgs = false
        else row.args.push(unquote((item[1] ?? '')))
      }
      continue
    }
    const indent = (pair[1] ?? '').length
    const key = (pair[2] ?? '')
    const value = (pair[3] ?? '')
    if (key === 'config') { inArgs = false; inEnv = false; continue }
    if (key === 'env') { inArgs = false; inEnv = true; envIndent = indent; continue }
    if (key === 'args') { inArgs = true; inEnv = false; continue }
    if (inEnv && indent > envIndent) { row.envKeys.push(key); continue }
    inEnv = false
    inArgs = false
    if (key === 'serverName') row.serverName = unquote(value) || id
    else if (key === 'description') row.description = unquote(value)
    else if (key === 'transport') row.transport = unquote(value)
    else if (key === 'command') row.command = unquote(value)
    else if (key === 'url') row.url = unquote(value)
  }
  return row
}

/**
 * Read every MCP row of a patch file.
 * @param text - the patch file content.
 * @returns the rows in file order, with `problem` empty and `toolCount` and `toolTokens` 0.
 */
export function parseRows(text: string): McpServerRow[] {
  const lines = linesOf(text)
  return locateRows(lines).map(span => readRow(lines.slice(span.start + 1, span.end), span.id))
}

/** Fields of a validated add request. */
export interface RowRequest {
  serverName: string
  /** Untrusted wire value: checked against the two supported transports. */
  transport: string
  description: string
  command: string
  args: readonly string[]
  url: string
  env: Readonly<Record<string, string>>
  headers: Readonly<Record<string, string>>
  signIn: boolean
}

/** First-connection time of a server whose user signs in on a web page. */
const SIGN_IN_TIMEOUT_MS = 300_000
/** Attempts of such a server: each one can open another sign-in page. */
const SIGN_IN_ATTEMPTS = 2

/** Render one map of single-line strings, or say which entry is invalid. */
function renderMap(name: string, values: Readonly<Record<string, string>>): string[] | { error: string } {
  const entries = Object.entries(values)
  if (entries.length === 0) return []
  const out = [`        ${name}:`]
  for (const [key, value] of entries) {
    if (!MAP_KEY.test(key) || /[\r\n]/.test(value)) return { error: `${name} entry "${key}" is invalid` }
    out.push(`          ${key}: ${yamlString(value)}`)
  }
  return out
}

/**
 * Validate an add request and render its row block.
 * @param input - the requested server.
 * @returns the YAML block and row id, or the reason the request is invalid.
 */
export function renderRow(input: RowRequest): { block: string; rowId: string } | { error: string } {
  const { serverName, transport } = input
  if (!SERVER_NAME_PATTERN.test(serverName)) return { error: 'serverName must be 1-32 characters of [A-Za-z0-9_-]' }
  if (transport !== 'stdio' && transport !== 'streamable-http') return { error: 'transport must be stdio or streamable-http' }
  const rowId = `mcp-${serverName}`
  const out = [
    '- insert:',
    `    - id: ${rowId}`,
    `      name: '${MCP_CLIENT_MODULE}'`,
    '      config:',
    `        serverName: ${yamlString(serverName)}`,
  ]
  if (input.description !== '') out.push(`        description: ${yamlString(input.description)}`)
  if (transport === 'stdio') {
    if (input.command === '' || /[\r\n]/.test(input.command)) return { error: 'stdio requires a single-line command' }
    out.push('        transport: stdio', `        command: ${yamlString(input.command)}`)
    if (input.args.length > 0) {
      out.push('        args:')
      for (const arg of input.args) {
        if (/[\r\n]/.test(arg)) return { error: 'args cannot contain line breaks' }
        out.push(`          - ${yamlString(arg)}`)
      }
    }
    const env = renderMap('env', input.env)
    if ('error' in env) return env
    out.push(...env)
  } else {
    if (!/^https?:\/\//.test(input.url)) return { error: 'streamable-http requires an http(s) url' }
    out.push('        transport: streamable-http', `        url: ${yamlString(input.url)}`)
    const headers = renderMap('headers', input.headers)
    if ('error' in headers) return headers
    out.push(...headers)
  }
  if (input.signIn) {
    out.push(`        connectTimeoutMs: ${String(SIGN_IN_TIMEOUT_MS)}`, '        reconnect:', `          maxAttempts: ${String(SIGN_IN_ATTEMPTS)}`)
  }
  return { block: `${out.join('\n')}\n`, rowId }
}

/**
 * Append a rendered row block to the file.
 * @param text - the current patch file content.
 * @param block - the block from {@link renderRow}.
 * @returns the next file content.
 */
export function appendRow(text: string, block: string): string {
  if (text === '') return block
  // A profile with nothing to patch is written `[]`; a block sequence after it would not parse.
  const lines = linesOf(text)
  const content = lines.filter(line => !isBlankOrComment(line))
  const only = content[0] ?? ''
  if (content.length === 1 && EMPTY_LIST.test(only)) {
    const marker = lines.indexOf(only)
    const before = lines.slice(0, marker)
    // Keep a blank line between the file's header comments and the first row.
    if (before.length > 0 && before.at(-1)?.trim() !== '') before.push('')
    return [...before, ...block.trimEnd().split('\n'), ...lines.slice(marker + 1)].join('\n')
  }
  return `${text.endsWith('\n') ? text : `${text}\n`}\n${block}`
}

/** Keep a patch file with no rows left a valid empty list instead of a bare comment. */
function keepValid(text: string): string {
  return linesOf(text).every(isBlankOrComment) ? `${text.trimEnd()}\n[]\n` : text
}

/**
 * Remove one MCP row block, leaving the rest of the file untouched.
 * @param text - the current patch file content.
 * @param rowId - the row's Loader entry id.
 * @returns the next content, or undefined when no MCP row has that id.
 */
export function removeRow(text: string, rowId: string): string | undefined {
  const lines = linesOf(text)
  const span = locateRows(lines).find(candidate => candidate.id === rowId)
  if (span === undefined) return undefined
  // The comment block directly above a row describes it and leaves with it.
  let start = span.start
  while (start > 0 && at(lines, start - 1).trim().startsWith('#')) start -= 1
  // An `insert:` wrapper left with no rows would be a bare key: drop it with its last row.
  let next = span.end
  while (next < lines.length && isBlankOrComment(at(lines, next))) next += 1
  const hasSibling = next < lines.length
    && NEXT_ROW.test(at(lines, next))
    && indentOf(at(lines, next)) >= indentOf(at(lines, span.start))
  let wrapper = start
  while (wrapper > 0 && at(lines, wrapper - 1).trim() === '') wrapper -= 1
  if (wrapper > 0 && INSERT_WRAPPER.test(at(lines, wrapper - 1)) && !hasSibling) start = wrapper - 1
  return keepValid([...lines.slice(0, start), ...lines.slice(span.end)].join('\n').replaceAll(/\n{3,}/g, '\n\n'))
}

/**
 * Set or replace the `description:` of one MCP row.
 * @param text - the current patch file content.
 * @param rowId - the row's Loader entry id.
 * @param description - the new guidance text.
 * @returns the next content, or undefined when the row or its `serverName` line is missing.
 */
export function setDescription(text: string, rowId: string, description: string): string | undefined {
  const lines = linesOf(text)
  const span = locateRows(lines).find(candidate => candidate.id === rowId)
  if (span === undefined) return undefined
  const value = cleanDescription(description)
  for (let k = span.start; k < span.end; k += 1) {
    const existing = /^(\s*)description:\s*.*$/.exec(at(lines, k))
    if (existing !== null) {
      lines[k] = `${(existing[1] ?? '')}description: ${yamlString(value)}`
      return lines.join('\n')
    }
  }
  for (let k = span.start; k < span.end; k += 1) {
    const anchor = /^(\s*)serverName:\s*.*$/.exec(at(lines, k))
    if (anchor !== null) {
      lines.splice(k + 1, 0, `${(anchor[1] ?? '')}description: ${yamlString(value)}`)
      return lines.join('\n')
    }
  }
  return undefined
}

/**
 * Compose the model-facing server guide from the described rows.
 * @param rows - the servers a session can activate.
 * @returns the prompt text, or empty when no row carries a description.
 */
export function composeGuide(rows: readonly Pick<McpServerRow, 'serverName' | 'description'>[]): string {
  const described = rows.filter(row => row.description !== '')
  if (described.length === 0) return ''
  return [
    'MCP servers are available but inactive in each session. Their tools (named mcp__<server>__<tool>) stay hidden until you call mcp_use with the server name; mcp_list shows them all and mcp_release hides one again. Choose by these notes:',
    ...described.map(row => `- ${row.serverName}: ${row.description}`),
  ].join('\n')
}
