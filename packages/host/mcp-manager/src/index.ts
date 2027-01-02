/**
 * Remote service behind the MCP settings tab: lists, adds, removes, and
 * describes the MCP server rows of this installation's profile patch file, and
 * tells the model which server to pick by its written description.
 * @module @eddym06/traceagent-host-mcp-manager
 */

import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { withFileLock, writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import { taHomePath } from '@eddym06/traceagent-home-paths'
import { BlockAssembler, createUserMessage } from '@eddym06/traceagent-llm'
import type { GenerateOptions } from '@eddym06/traceagent-llm'
import type {} from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-system-prompt'
import type {} from '@eddym06/traceagent-agent-default-model'
import type {} from '@eddym06/traceagent-envylock'
import type {} from '@eddym06/traceagent-mcp-client'
import type {} from '@eddym06/traceagent-subprocess'
import {
  appendRow, cleanDescription, composeGuide, parseRows, removeRow, renderRow, setDescription,
} from './patch-file.ts'
import { McpSessionGate, type McpGateServer } from './lazy.ts'
import type {
  McpActionResult, McpAddInput, McpDescribeInput, McpLaunchers, McpManagerSnapshot, McpRemoveInput, McpServerRow,
} from './types.ts'

export type * from './types.ts'
export type { McpGateServer } from './lazy.ts'

declare module '@eddym06/cordis' {
  interface Context {
    /** MCP servers of this installation: those of the patch file and those another plugin provides. */
    mcpManager: McpManagerGateway
  }
}

/** Plugin configuration. */
export interface Config {
  /**
   * Patch file whose MCP rows this service manages. Omission resolves to the
   * `web` profile's patch under this installation's home (`$TA_HOME`), so each
   * installation manages its own servers.
   */
  patchPath?: string
}

/** Profile whose patch file the Web UI edits. */
const WEB_PROFILE = 'web'
/** Section order: after the persona and tool sections, near the end of the system prompt. */
const GUIDE_SECTION_ORDER = 900_000_000
/** How often a fresh server is checked for its first registered tools. */
const TOOL_POLL_MS = 700
/** Polls before a server that never registers a tool is given up on (~28 s). */
const TOOL_POLL_LIMIT = 40
/** Most tools quoted to the model when it writes a description. */
const DIGEST_TOOL_LIMIT = 60
/** Byte budget of the tool digest sent to the model. */
const DIGEST_CHAR_BUDGET = 6000
/** Output cap of the description pass. */
const DESCRIBE_MAX_TOKENS = 340
/** Characters per token of the heuristic that prices tool definitions, as the token meter prices them. */
const CHARS_PER_TOKEN = 4

/** Reference to a private value inside `env` or `headers` of an add request. */
const SECRET_REFERENCE = /\{\{([A-Z][A-Z0-9_]*)\}\}/g

/** Start of the vault names of one server's private values; `removeServer` deletes only such names. */
function secretPrefix(serverName: string): string {
  return `MCP_${serverName.toUpperCase().replaceAll('-', '_')}_`
}

/** Live tool counts and estimated definition tokens per MCP server name, from the registered `mcp__<server>__<tool>` schemas. */
function countTools(schemas: readonly { name: string }[]): Map<string, { count: number; tokens: number }> {
  const totals = new Map<string, { count: number; tokens: number }>()
  for (const schema of schemas) {
    if (!schema.name.startsWith('mcp__')) continue
    const rest = schema.name.slice('mcp__'.length)
    const cut = rest.indexOf('__')
    if (cut <= 0) continue
    const server = rest.slice(0, cut)
    const total = totals.get(server) ?? { count: 0, tokens: 0 }
    total.count += 1
    total.tokens += Math.ceil(JSON.stringify(schema).length / CHARS_PER_TOKEN)
    totals.set(server, total)
  }
  return totals
}

/** Remote-only service managing the profile patch file's MCP rows. */
export class McpManagerGateway extends TypertRemoteService {
  static inject = ['subprocess', 'tools', 'systemPrompt']

  /** Runtime schema. */
  static Config = z.object({
    patchPath: z.string(),
  }) as z<Config>

  private readonly patchPath: string
  private guide = ''
  private readonly stop = new AbortController()
  /** Servers another plugin connects, by name; they are not in the patch file. */
  private readonly provided = new Map<string, McpGateServer>()
  /** Why each server's last connection attempt failed. */
  private readonly problems = new Map<string, string>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'mcpManager')
    this.patchPath = config.patchPath ?? taHomePath('profiles', WEB_PROFILE, 'cordis.patch.yml')
    ctx.effect(() => ctx.systemPrompt.section({
      name: 'mcp-server-guide',
      order: GUIDE_SECTION_ORDER,
      text: () => this.guide,
    }), 'mcp-manager: server guide section')
    ctx.on('tools/change', () => { void this.refreshGuide() })
    ctx.on('mcp/connection', ({ serverName, status }) => {
      if (status.state === 'connected') this.problems.delete(serverName)
      // A server can repeat the key it was given in its refusal.
      else this.problems.set(serverName, ctx.get('envylock')?.mask(status.reason) ?? status.reason)
    })
    // Every session starts with the MCP tools hidden; the model activates servers itself.
    void new McpSessionGate(ctx, async () => [...await this.rows(), ...this.provided.values()])
    ctx.effect(() => () => { this.stop.abort() }, 'mcp-manager: cancel background work')
    void this.refreshGuide()
  }

  /** Read the patch file; a missing file is an empty profile, not a failure. */
  private async read(): Promise<string> {
    try {
      return await readFile(this.patchPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw error
    }
  }

  /** Serialize one read-modify-write cycle against other writers of the file. */
  private async edit<T>(change: (text: string) => { next: string; result: T } | { failure: string }): Promise<T | { failure: string }> {
    await mkdir(dirname(this.patchPath), { recursive: true })
    return withFileLock(this.patchPath, async () => {
      const outcome = change(await this.read())
      if ('failure' in outcome) return outcome
      await writeFileAtomic(this.patchPath, outcome.next, { mode: 0o600 })
      return outcome.result
    })
  }

  /** Rows of the file with their live tool counts. */
  private async rows(): Promise<McpServerRow[]> {
    const rows = parseRows(await this.read())
    const totals = countTools(this.ctx.tools.schemas())
    for (const row of rows) {
      row.toolCount = totals.get(row.serverName)?.count ?? 0
      row.toolTokens = totals.get(row.serverName)?.tokens ?? 0
      row.problem = this.problems.get(row.serverName) ?? ''
    }
    return rows
  }

  /** Recompute the model-facing guide from the file. */
  private async refreshGuide(): Promise<void> {
    try {
      this.guide = composeGuide([...parseRows(await this.read()), ...this.provided.values()])
    } catch (error) {
      this.ctx.logger.warn(`mcp-manager: cannot read ${this.patchPath}: ${String(error)}`)
      this.guide = ''
    }
  }

  /**
   * Offer the model a server that the calling plugin connects itself. It is
   * activated per session like the others, and it stays out of the patch file
   * and of {@link listServers}, because its plugin decides when it exists.
   * @param server - its name, when to use it, and how to make it ready.
   * @returns the disposer that withdraws it.
   * @throws when another plugin already provides a server of that name.
   */
  provide(server: McpGateServer): () => void {
    if (this.provided.has(server.serverName)) throw new Error(`mcp-manager: a server named "${server.serverName}" is already provided`)
    this.provided.set(server.serverName, server)
    void this.refreshGuide()
    return () => {
      if (this.provided.get(server.serverName) !== server) return
      this.provided.delete(server.serverName)
      void this.refreshGuide()
    }
  }

  /** Wait until a server has registered at least one tool. */
  private async waitForTools(serverName: string): Promise<void> {
    const prefix = `mcp__${serverName}__`
    for (let poll = 0; poll < TOOL_POLL_LIMIT; poll += 1) {
      if (this.ctx.tools.schemas().some(schema => schema.name.startsWith(prefix))) return
      await sleep(TOOL_POLL_MS, undefined, { signal: this.stop.signal })
    }
    throw new Error(`server "${serverName}" registered no tools`)
  }

  /** Ask the default model for a short "when to use this server" note from the server's tools. */
  private async generate(serverName: string): Promise<string> {
    const prefix = `mcp__${serverName}__`
    const lines: string[] = []
    let used = 0
    for (const schema of this.ctx.tools.schemas()) {
      if (!schema.name.startsWith(prefix) || lines.length >= DIGEST_TOOL_LIMIT) continue
      const summary = schema.description.replaceAll(/\s+/g, ' ').trim().slice(0, 240)
      const line = `- ${schema.name.slice(prefix.length)}: ${summary === '' ? 'no description' : summary}`
      used += line.length
      if (used > DIGEST_CHAR_BUDGET) break
      lines.push(line)
    }
    const selection = this.ctx.get('agentDefaultModel')?.currentSelection()
    const llm = this.ctx.get('llm')
    if (selection === undefined || llm === undefined) throw new Error('no default model is available')
    const options: GenerateOptions = {
      provider: selection.provider,
      model: selection.model,
      temperature: 0.2,
      maxTokens: DESCRIBE_MAX_TOKENS,
      signal: this.stop.signal,
      system: 'You document MCP servers for an AI assistant. Reply with the description only: no preface, quotes, or markdown.',
      messages: [createUserMessage({
        content: [{
          type: 'text',
          text: `The MCP server "${serverName}" exposes these tools:\n\n${lines.join('\n') || '(no tools yet)'}\n\n`
            + 'Write 2-3 sentences telling the assistant WHEN and FOR WHAT to use this server: the tasks it solves, the kinds of requests that call for it, and when not to use it. '
            + 'Do not list the tools; this is a decision guide. Write in the language the tool descriptions use.',
        }],
        source: { kind: 'plugin', plugin: 'ta-host-mcp-manager' },
      })],
    }
    const assembler = new BlockAssembler()
    for await (const chunk of llm.stream(options)) assembler.push(chunk)
    const finish = assembler.finish
    if (finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
      throw new Error(`model call ended with ${finish.kind}`)
    }
    const text = assembler.blocks()
      .flatMap(block => block.type === 'text' ? [block.text] : [])
      .join(' ')
      .replace(/^```[a-zA-Z]*\n?/, '')
      .replace(/```\s*$/, '')
    const note = cleanDescription(text)
    if (note === '') throw new Error('the model returned an empty description')
    return note
  }

  /** Store a description on one row, keeping the guide in step. */
  private async store(rowId: string, description: string): Promise<string | undefined> {
    const outcome = await this.edit((text) => {
      const next = setDescription(text, rowId, description)
      return next === undefined ? { failure: `row ${rowId} not found` } : { next, result: undefined }
    })
    await this.refreshGuide()
    return outcome !== undefined && 'failure' in outcome ? outcome.failure : undefined
  }

  /** Write a generated description once the server's tools are registered; failures are logged, not surfaced. */
  private async describeInBackground(rowId: string, serverName: string): Promise<void> {
    try {
      await this.waitForTools(serverName)
      const failure = await this.store(rowId, await this.generate(serverName))
      if (failure !== undefined) this.ctx.logger.warn(`mcp-manager: describe ${rowId}: ${failure}`)
    } catch (error) {
      if (!this.stop.signal.aborted) this.ctx.logger.warn(`mcp-manager: describe ${rowId}: ${String(error)}`)
    }
  }

  /**
   * List the MCP rows of this installation's patch file with live tool counts.
   * @returns the patch path and its rows in file order.
   */
  @Remote('listServers')
  async listServers(): Promise<McpManagerSnapshot> {
    const rows = await this.rows()
    this.guide = composeGuide([...rows, ...this.provided.values()])
    return { path: this.patchPath, rows }
  }

  /**
   * Look for the programs that start MCP servers.
   * @returns which of them this computer has.
   */
  @Remote('checkLaunchers')
  async checkLaunchers(): Promise<McpLaunchers> {
    const has = async (program: string): Promise<boolean> => {
      try {
        await this.ctx.subprocess.resolveExecutable(program)
        return true
      } catch {
        // The lookup rejects only when the program is not on the PATH.
        return false
      }
    }
    const [npx, uvx] = await Promise.all([has('npx'), has('uvx')])
    return { npx, uvx }
  }

  /**
   * Store the private values of an add request and put their names in its place.
   * Nothing is stored when a reference or the row itself is invalid.
   */
  private async keepSecrets(serverName: string, input: McpAddInput): Promise<{ failure: string } | undefined> {
    const secrets = input.secrets ?? []
    if (secrets.length === 0) return undefined
    const vault = this.ctx.get('envylock')
    if (vault === undefined) return { failure: 'this installation has no EnvyLock vault to keep the key in' }
    try {
      await vault.saveShared(secrets.map(({ key, label, value }) => ({
        name: secretPrefix(serverName) + key, label, purpose: `Used by the "${serverName}" connector.`, value,
      })))
      return undefined
    } catch (error) {
      return { failure: vault.mask(error instanceof Error ? error.message : String(error)) }
    }
  }

  /**
   * Append one server row. With no description a background pass writes one
   * once the server has connected and registered its tools.
   * @param input - the server to add.
   * @returns the new row id, or the reason the request was refused.
   */
  @Remote('addServer')
  async addServer(input: McpAddInput): Promise<McpActionResult> {
    const description = cleanDescription(input.description ?? '')
    const serverName = input.serverName.trim()
    const keys = new Set((input.secrets ?? []).map(secret => secret.key))
    const unknown: string[] = []
    const label = (values: Record<string, string> = {}): Record<string, string> => Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, value.replaceAll(SECRET_REFERENCE, (_reference, key: string) => {
        if (!keys.has(key)) unknown.push(key)
        return `[EnvyLock:${secretPrefix(serverName)}${key}]`
      })]),
    )
    const env = label(input.env)
    const headers = label(input.headers)
    if (unknown.length > 0) return { ok: false, error: `no value was given for ${unknown.join(', ')}` }
    const rendered = renderRow({
      serverName,
      transport: input.transport,
      description,
      command: (input.command ?? '').trim(),
      args: input.args ?? [],
      url: (input.url ?? '').trim(),
      env,
      headers,
      signIn: input.signIn ?? false,
    })
    if ('error' in rendered) return { ok: false, error: rendered.error }
    const taken = (rows: readonly McpServerRow[]): { failure: string } | undefined =>
      this.provided.has(serverName) || rows.some(row => row.serverName === serverName || row.id === rendered.rowId)
        ? { failure: `a server named "${serverName}" already exists` }
        : undefined
    // Before the values are stored, so a repeated request cannot replace the key of the existing server.
    const refused = taken(parseRows(await this.read())) ?? await this.keepSecrets(serverName, input)
    if (refused !== undefined) return { ok: false, error: refused.failure }
    this.problems.delete(serverName)
    const written = this.edit((text) => {
      const conflict = taken(parseRows(text))
      if (conflict !== undefined) return conflict
      return { next: appendRow(text, rendered.block), result: undefined }
    })
    const outcome = await written.catch(async (error: unknown) => {
      await this.forgetSecrets(parseRows(rendered.block)[0])
      return { failure: error instanceof Error ? error.message : String(error) }
    })
    if (outcome !== undefined) return { ok: false, error: outcome.failure }
    await this.refreshGuide()
    if (description === '') void this.describeInBackground(rendered.rowId, serverName)
    return { ok: true, rowId: rendered.rowId, describing: description === '' }
  }

  /** Delete the vault values that {@link addServer} stored for a removed row. */
  private async forgetSecrets(row: McpServerRow | undefined): Promise<void> {
    const vault = this.ctx.get('envylock')
    if (row === undefined || vault === undefined) return
    for (const name of row.secretNames) {
      if (name.startsWith(secretPrefix(row.serverName))) await vault.remove({ name, scope: 'global' })
    }
  }

  /**
   * Remove one server row and the private values stored with it; the profile's live reload disconnects the server.
   * @param input - the row to remove.
   * @returns the removed row id, or the reason nothing was removed.
   */
  @Remote('removeServer')
  async removeServer(input: McpRemoveInput): Promise<McpActionResult> {
    const outcome = await this.edit((text) => {
      const next = removeRow(text, input.id)
      if (next === undefined) return { failure: `row ${input.id} not found` }
      return { next, result: parseRows(text).find(row => row.id === input.id) }
    })
    if (outcome !== undefined && 'failure' in outcome) return { ok: false, error: outcome.failure }
    if (outcome !== undefined) this.problems.delete(outcome.serverName)
    await this.forgetSecrets(outcome)
    await this.refreshGuide()
    return { ok: true, rowId: input.id }
  }

  /**
   * Store a description on a row: the given text, or one the model writes from
   * the server's registered tools.
   * @param input - the row and optionally the text to store.
   * @returns the row id, or the reason no description was stored.
   */
  @Remote('describeServer')
  async describeServer(input: McpDescribeInput): Promise<McpActionResult> {
    try {
      const row = parseRows(await this.read()).find(candidate => candidate.id === input.id)
      if (row === undefined) return { ok: false, error: `row ${input.id} not found` }
      let description = cleanDescription(input.description ?? '')
      if (description === '') {
        await this.waitForTools(row.serverName)
        description = await this.generate(row.serverName)
      }
      const failure = await this.store(input.id, description)
      return failure === undefined ? { ok: true, rowId: input.id } : { ok: false, error: failure }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

export default McpManagerGateway
