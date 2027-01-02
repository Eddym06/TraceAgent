/**
 * Per-session activation of MCP servers.
 *
 * Servers stay connected in the host, but a new session starts with all of
 * their tools hidden: the model sees only each server's written description.
 * When it decides it needs one, it calls `mcp_use` and that server's tools
 * become visible to that session alone; `mcp_release` hides them again.
 * The model therefore chooses what it works with, keeps its request small, and
 * can switch to another server when one fails.
 * @module @eddym06/traceagent-host-mcp-manager/lazy
 */

import type { Context } from '@eddym06/cordis'
import { defineTool } from '@eddym06/traceagent-tools'
import type { ToolExecution } from '@eddym06/traceagent-tools'

/** What the gate needs to know of one server. */
export interface McpGateServer {
  /** Namespace of the server's tools. */
  readonly serverName: string
  /** Guidance telling the model when to use this server; empty when unwritten. */
  readonly description: string
  /**
   * Make a server ready whose program may be closed.
   * @param signal - cancels the wait.
   * @returns completion once its tools are registered; rejects with the reason the model reads.
   */
  readonly start?: (signal: AbortSignal) => Promise<void>
  /** @returns what the model should know before its first call, read at each activation. */
  readonly instructions?: () => string
}

/** Structural view of an agent: its scoped context and identity. */
interface GateAgent {
  readonly ctx: Context
  readonly id: string
}

/** One session's activation state. */
interface AgentState {
  readonly enabled: Set<string>
  deny: string
  lift: (() => void) | undefined
}

/**
 * `mcp__<server>__<tool>` names among `names`, grouped by server.
 * @param names - tool names to group.
 * @returns tool names keyed by server name.
 */
export function serverTools(names: readonly string[]): Map<string, string[]> {
  const byServer = new Map<string, string[]>()
  for (const name of names) {
    if (!name.startsWith('mcp__')) continue
    const rest = name.slice('mcp__'.length)
    const cut = rest.indexOf('__')
    if (cut <= 0) continue
    const server = rest.slice(0, cut)
    byServer.set(server, [...byServer.get(server) ?? [], name])
  }
  return byServer
}

/** Hides every MCP tool from each session until that session activates its server. */
export class McpSessionGate {
  private readonly agents = new Map<GateAgent, AgentState>()

  /**
   * @param ctx - the plugin context (`ctx.tools` must be mounted).
   * @param rows - reads the servers a session can activate.
   */
  constructor(private readonly ctx: Context, private readonly rows: () => Promise<readonly McpGateServer[]>) {
    ctx.on('agent/created' as never, ((event: { agent: GateAgent }) => {
      this.agents.set(event.agent, { enabled: new Set(), deny: '', lift: undefined })
      this.apply(event.agent)
    }) as never)
    ctx.on('agent/disposed' as never, ((event: { agent: GateAgent }) => {
      this.agents.get(event.agent)?.lift?.()
      this.agents.delete(event.agent)
    }) as never)
    ctx.on('tools/change', () => { for (const agent of this.agents.keys()) this.apply(agent) })
    ctx.effect(() => () => {
      for (const state of this.agents.values()) state.lift?.()
      this.agents.clear()
    }, 'mcp-manager: lift session MCP restrictions')
    this.register()
  }

  /**
   * Servers a session has activated.
   * @param agent - agent whose session is asked about.
   * @returns servers a session has activated.
   */
  enabledFor(agent: GateAgent): readonly string[] {
    return [...this.agents.get(agent)?.enabled ?? []]
  }

  /** Recompute the session's restriction from the tools now registered. */
  private apply(agent: GateAgent): void {
    const state = this.agents.get(agent)
    if (state === undefined) return
    const names = this.ctx.tools.schemas().map(schema => schema.name)
    const deny: string[] = []
    for (const [server, tools] of serverTools(names)) if (!state.enabled.has(server)) deny.push(...tools)
    deny.sort()
    const signature = deny.join('\n')
    if (signature === state.deny) return
    // Lifting announces a tool change, which calls this again: the new state must be in place by then,
    // or the nested call adds a second restriction that nothing lifts.
    const { lift } = state
    state.lift = undefined
    state.deny = signature
    lift?.()
    if (deny.length > 0) state.lift = agent.ctx.tools.restrict({ deny })
  }

  private agentOf(exec: ToolExecution): GateAgent {
    const agent = exec.agent as unknown as GateAgent | undefined
    if (agent === undefined || !this.agents.has(agent)) throw new Error('MCP servers are activated per session; no session is bound to this call')
    return agent
  }

  private register(): void {
    const ctx = this.ctx
    ctx.tools.register(defineTool({
      name: 'mcp_list',
      description: 'List the MCP servers this installation has, what each is for, and whether it is active in this session. Call mcp_use to activate one before using its tools.',
      parameters: {},
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { servers: { type: 'string', required: true } } },
        render: (_args, value) => [{ type: 'text', text: value.servers }],
      },
      execute: async (_args: Record<string, never>, exec) => {
        const agent = this.agentOf(exec)
        const rows = await this.rows()
        const tools = serverTools(ctx.tools.schemas().map(schema => schema.name))
        const enabled = this.agents.get(agent)?.enabled ?? new Set<string>()
        if (rows.length === 0) return { servers: 'No MCP servers are configured.' }
        return {
          servers: rows.map((row) => {
            const count = tools.get(row.serverName)?.length ?? 0
            const state = enabled.has(row.serverName) ? 'active' : count === 0 ? 'not connected' : 'inactive'
            return `- ${row.serverName} [${state}, ${String(count)} tools]: ${row.description === '' ? '(no description yet)' : row.description}`
          }).join('\n'),
        }
      },
    }))

    ctx.tools.register(defineTool({
      name: 'mcp_use',
      description: 'Activate an MCP server for this session so its tools appear (named mcp__<server>__<tool>). Pick the server from the descriptions in mcp_list. If it fails or is the wrong one, mcp_release it and try another.',
      parameters: { server: { type: 'string', required: true, description: 'Server name as shown by mcp_list.' } },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { activated: { type: 'string', required: true } } },
        render: (_args, value) => [{ type: 'text', text: value.activated }],
      },
      execute: async (args: { server: string }, exec) => {
        const agent = this.agentOf(exec)
        const rows = await this.rows()
        const server = rows.find(row => row.serverName === args.server)
        if (server === undefined) {
          throw new Error(`unknown MCP server "${args.server}"; configured: ${rows.map(row => row.serverName).join(', ') || 'none'}`)
        }
        await server.start?.(exec.signal)
        const tools = serverTools(ctx.tools.schemas().map(schema => schema.name)).get(args.server) ?? []
        if (tools.length === 0) {
          throw new Error(`MCP server "${args.server}" is configured but exposes no tools; it may have failed to start. Check its command in Settings, or use another server.`)
        }
        this.agents.get(agent)?.enabled.add(args.server)
        this.apply(agent)
        const instructions = server.instructions?.() ?? ''
        return {
          activated: `Activated ${args.server}. Its tools are now available from your next step: ${tools.join(', ')}`
            + (instructions === '' ? '' : `\n\n${instructions}`),
        }
      },
    }))

    ctx.tools.register(defineTool({
      name: 'mcp_release',
      description: 'Deactivate an MCP server for this session and hide its tools again.',
      parameters: { server: { type: 'string', required: true, description: 'Server name as shown by mcp_list.' } },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { released: { type: 'string', required: true } } },
        render: (_args, value) => [{ type: 'text', text: value.released }],
      },
      execute: (args: { server: string }, exec) => {
        const agent = this.agentOf(exec)
        this.agents.get(agent)?.enabled.delete(args.server)
        this.apply(agent)
        return Promise.resolve({ released: `Released ${args.server}.` })
      },
    }))
  }
}
