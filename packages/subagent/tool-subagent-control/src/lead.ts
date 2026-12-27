/**
 * Lead-agent tools: `agent_status`, `agent_restrict` and `agent_delete`. A lead
 * is any live agent above the target in the deployment chain; agents that merely
 * coexist can neither see nor touch each other. The tools add no authority of
 * their own: they only reach agents the caller deployed, directly or through
 * intermediate agents.
 * @module @eddym06/traceagent-tool-subagent-control/lead
 */

import type { Context } from '@eddym06/cordis'
import { brandString } from '@eddym06/traceagent-brand'
import { defineTool } from '@eddym06/traceagent-tools'
import type { Agent } from '@eddym06/traceagent-agent'
import { SessionSeq } from '@eddym06/traceagent-session'
import type { SessionId } from '@eddym06/traceagent-session'
// Type-only: merges the `approval/*` session-event payloads.
import type {} from '@eddym06/traceagent-user-approval'

interface Restriction {
  readonly allow: string[]
  readonly deny: string[]
  readonly lift: () => void
}

const restrictions = new WeakMap<Agent, Restriction>()

/**
 * Live agents that `leader` deployed, directly or through other agents, with their depth.
 * @param ctx - plugin context the call runs in.
 * @param leader - agent whose descendants are listed.
 * @returns every descendant agent.
 */
export function descendantsOf(ctx: Context, leader: Agent): { agent: Agent; parent: Agent; depth: number }[] {
  const agents = ctx.get('agents')
  if (agents === undefined) return []
  const result: { agent: Agent; parent: Agent; depth: number }[] = []
  const seen = new Set<Agent>([leader])
  const walk = (parent: Agent, depth: number): void => {
    for (const candidate of agents.list()) {
      if (seen.has(candidate) || !agents.isOwnedBy(candidate.id, parent)) continue
      seen.add(candidate)
      result.push({ agent: candidate, parent, depth })
      walk(candidate, depth + 1)
    }
  }
  walk(leader, 1)
  return result
}

function ownedTarget(ctx: Context, caller: Agent | undefined, id: string): { agent: Agent; parent: Agent } {
  if (caller === undefined) throw new Error('this tool requires a calling agent')
  const found = descendantsOf(ctx, caller).find(entry => String(entry.agent.id) === id)
  if (found === undefined) throw new Error(`agent ${id} is not one of the agents you deployed; only a lead can manage its own agents`)
  return found
}

/** Longest argument text shown for a child's latest tool call. */
const PREVIEW_CHARS = 120

/**
 * What a running agent is doing, read from its own log: its step in the open
 * turn, its latest tool call, and whether that call waits for an approval.
 * @param agent - the live agent.
 * @returns the text after its status, or an empty string outside a turn.
 */
function activityOf(agent: Agent): string {
  if (agent.status !== 'running') return ''
  let steps = 0
  let call: string | undefined
  let approval: string | undefined
  for (let seq = agent.session.seq - 1; seq >= 0; seq -= 1) {
    // oxlint-disable-next-line typescript/no-deprecated -- Reads only the open turn at the end of the log.
    const event = agent.session.eventAt(SessionSeq(seq))
    if (event === undefined || event.type === 'turn/start') break
    if (event.type === 'step/start') steps += 1
    if (event.type === 'approval/decided') approval ??= ''
    if (event.type === 'approval/asked') approval ??= event.data.toolName
    if (event.type === 'tool/call' && call === undefined) {
      const text = event.data.arguments.replaceAll(/\s+/g, ' ')
      call = `${event.data.name} ${text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text}`
    }
  }
  return [
    steps === 0 ? '' : ` step ${String(steps)}`,
    call === undefined ? '' : `, latest call: ${call}`,
    approval === undefined || approval === '' ? '' : `, waiting for approval of ${approval}`,
  ].join('')
}

function describe(agent: Agent): string {
  const restriction = restrictions.get(agent)
  if (restriction === undefined) return `${String(agent.id)} [${agent.status}]${activityOf(agent)}`
  const parts = [restriction.allow.length > 0 ? `allow: ${restriction.allow.join(',')}` : '', restriction.deny.length > 0 ? `deny: ${restriction.deny.join(',')}` : '']
  return `${String(agent.id)} [${agent.status}] restricted(${parts.filter(Boolean).join('; ')})${activityOf(agent)}`
}

const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
  render: (_args: unknown, value: { text: string }) => [{ type: 'text' as const, text: value.text }],
} as const

/**
 * Register the lead tools.
 * @param ctx - context carrying the tool registry, agents and subagents.
 */
export function registerLeadTools(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'agent_status',
    description: 'List the agents you deployed (directly or through other agents), whether each is running or idle, and any tool restriction you put on it. Agents deployed by others are never shown.',
    parameters: {},
    output: TEXT_OUTPUT,
    execute(_args: Record<string, never>, exec) {
      if (exec.agent === undefined) throw new Error('agent_status requires a calling agent')
      const rows = descendantsOf(ctx, exec.agent)
      return Promise.resolve({ text: rows.length === 0 ? 'You have not deployed any agent.' : rows.map(row => `${'  '.repeat(row.depth - 1)}- ${describe(row.agent)}`).join('\n') })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'agent_restrict',
    description: 'Limit which tools an agent you deployed can use, or lift the limit. Pass `allow` (only these tools stay) and/or `deny` (these are removed); pass lift: true to remove your restriction. The change applies to its next step. Use it to keep a helper read-only or away from a risky tool.',
    parameters: {
      agent_id: { type: 'string', required: true, description: 'Id of an agent you deployed (see agent_status).' },
      allow: { type: 'array', items: { type: 'string' }, description: 'Tool names that stay visible; every other tool is hidden.' },
      deny: { type: 'array', items: { type: 'string' }, description: 'Tool names to hide.' },
      lift: { type: 'boolean', description: 'Remove the restriction you set before.' },
    },
    output: TEXT_OUTPUT,
    execute(args: { agent_id: string; allow?: string[]; deny?: string[]; lift?: boolean }, exec) {
      const { agent } = ownedTarget(ctx, exec.agent, args.agent_id)
      const allow = (args.allow ?? []).filter(name => name !== '')
      const deny = (args.deny ?? []).filter(name => name !== '')
      if (args.lift !== true && allow.length === 0 && deny.length === 0) throw new Error('pass allow and/or deny, or lift: true')
      restrictions.get(agent)?.lift()
      restrictions.delete(agent)
      if (args.lift === true) return Promise.resolve({ text: `Lifted the restriction on agent ${args.agent_id}.` })
      const lift = agent.ctx.tools.restrict({ ...allow.length > 0 ? { allow } : {}, ...deny.length > 0 ? { deny } : {} })
      restrictions.set(agent, { allow, deny, lift })
      return Promise.resolve({ text: `Restricted agent ${describe(agent)}` })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'agent_delete',
    description: 'Stop and remove an agent you deployed, together with the agents it deployed. Its running turn is interrupted first. The agent is gone afterwards and cannot receive messages; deploy a new one if you need it again.',
    parameters: { agent_id: { type: 'string', required: true, description: 'Id of an agent you deployed (see agent_status).' } },
    output: TEXT_OUTPUT,
    async execute(args: { agent_id: string }, exec) {
      const caller = exec.agent
      const { agent, parent } = ownedTarget(ctx, caller, args.agent_id)
      const id = brandString<SessionId>(args.agent_id)
      if (caller !== undefined) {
        try { ctx.subagents.interrupt(id, { kind: 'ancestor', agent: caller }) } catch { /* nothing was running */ }
      }
      await ctx.subagents.drainContinuableChildren(parent, [id])
      restrictions.get(agent)?.lift()
      restrictions.delete(agent)
      const gone = ctx.get('agents')?.get(id) === undefined
      return { text: gone ? `Agent ${args.agent_id} was removed.` : `Agent ${args.agent_id} was interrupted but is still registered; a one-shot agent finishes on its own.` }
    },
  }))
}
