/**
 * Remote service behind the MCP settings tab: lists, adds, removes, and
 * describes the MCP server rows of this installation's profile patch file, and
 * tells the model which server to pick by its written description.
 * @module @eddym06/traceagent-host-mcp-manager
 */

import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { Remote, TypertRemoteService } from '@eddym06/traceagent-typert-protocol'
import { withFileLock, writeFileAtomic } from '@eddym06/traceagent-atomic-write'
import { dshHomePath } from '@eddym06/traceagent-home-paths'
import { BlockAssembler, createUserMessage } from '@eddym06/traceagent-llm'
import type { GenerateOptions } from '@eddym06/traceagent-llm'
import type {} from '@eddym06/traceagent-tools'
import type {} from '@eddym06/traceagent-system-prompt'
import type {} from '@eddym06/traceagent-agent-default-model'
import {
  appendRow, cleanDescription, composeGuide, parseRows, removeRow, renderRow, setDescription,
} from './patch-file.ts'
import { McpSessionGate } from './lazy.ts'
import type {
  McpActionResult, McpAddInput, McpDescribeInput, McpManagerSnapshot, McpRemoveInput, McpServerRow,
} from './types.ts'

export type * from './types.ts'

/** Plugin configuration. */
export interface Config {
  /**
   * Patch file whose MCP rows this service manages. Omission resolves to the
   * `web` profile's patch under this installation's home (`$DSH_HOME`), so each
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
  static inject = ['tools', 'systemPrompt']

  /** Runtime schema. */
  static Config = z.object({
    patchPath: z.string(),
  }) as z<Config>

  private readonly patchPath: string
  private guide = ''
  private readonly stop = new AbortController()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'mcpManager')
    this.patchPath = config.patchPath ?? dshHomePath('profiles', WEB_PROFILE, 'cordis.patch.yml')
    ctx.effect(() => ctx.systemPrompt.section({
      name: 'mcp-server-guide',
      order: GUIDE_SECTION_ORDER,
      text: () => this.guide,
    }), 'mcp-manager: server guide section')
    ctx.on('tools/change', () => { void this.refreshGuide() })
    // Every session starts with the MCP tools hidden; the model activates servers itself.
    void new McpSessionGate(ctx, () => this.rows())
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
    }
    return rows
  }

  /** Recompute the model-facing guide from the file. */
  private async refreshGuide(): Promise<void> {
    try {
      this.guide = composeGuide(parseRows(await this.read()))
    } catch (error) {
      this.ctx.logger.warn(`mcp-manager: cannot read ${this.patchPath}: ${String(error)}`)
      this.guide = ''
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
        source: { kind: 'plugin', plugin: 'dsh-host-mcp-manager' },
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
    this.guide = composeGuide(rows)
    return { path: this.patchPath, rows }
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
    const rendered = renderRow({
      serverName: input.serverName.trim(),
      transport: input.transport,
      description,
      command: (input.command ?? '').trim(),
      args: input.args ?? [],
      url: (input.url ?? '').trim(),
    })
    if ('error' in rendered) return { ok: false, error: rendered.error }
    const outcome = await this.edit((text) => {
      if (parseRows(text).some(row => row.serverName === input.serverName.trim() || row.id === rendered.rowId)) {
        return { failure: `a server named "${input.serverName.trim()}" already exists` }
      }
      return { next: appendRow(text, rendered.block), result: undefined }
    })
    if (outcome !== undefined) return { ok: false, error: outcome.failure }
    await this.refreshGuide()
    if (description === '') void this.describeInBackground(rendered.rowId, input.serverName.trim())
    return { ok: true, rowId: rendered.rowId, describing: description === '' }
  }

  /**
   * Remove one server row; the profile's live reload disconnects the server.
   * @param input - the row to remove.
   * @returns the removed row id, or the reason nothing was removed.
   */
  @Remote('removeServer')
  async removeServer(input: McpRemoveInput): Promise<McpActionResult> {
    const outcome = await this.edit((text) => {
      const next = removeRow(text, input.id)
      return next === undefined ? { failure: `row ${input.id} not found` } : { next, result: undefined }
    })
    if (outcome !== undefined) return { ok: false, error: outcome.failure }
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
