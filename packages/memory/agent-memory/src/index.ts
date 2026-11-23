/**
 * Durable, agent-writable notebook scoped by workspace (the owning session's
 * raw `header.cwd`), surfaced as three tools (`memory_remember`, `memory_list`,
 * `memory_forget`) and re-injected as context at the start of every session
 * opened in the same workspace.
 * @module @eddym06/traceagent-agent-memory
 */

import type { Context } from '@eddym06/cordis'
import type { Agent, PreStepDecision } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { MemoryEntry } from './store.ts'
import { registerAgentMemoryTools } from './tools.ts'

export {
  AgentMemoryStore, MAX_ENTRIES_PER_SCOPE, MAX_ENTRY_TEXT_LENGTH,
  MemoryCapacityError, MemoryEntryNotFoundError, MemoryTextInvalidError,
} from './store.ts'
export type { MemoryEntry } from './store.ts'
export { registerAgentMemoryTools } from './tools.ts'
export { agentMemoryDomainSpec, MemoryEntryId, memoryEntryRecord } from './spec.ts'
export type { MemoryEntryRecord } from './spec.ts'

/** Cordis function-plugin name. */
export const name = 'agent-memory'
/**
 * Services required before future root agents can receive memory tools.
 * `agentMemory` itself is deliberately NOT mounted here: this module is
 * loaded once per session inside each agent preset's own composition (see
 * `packages/preset/agent-presets/presets/*\/agent.cordis.yml`), and a Cordis
 * Service (a stable single `ctx` key) published from within a per-session
 * scope is rejected as a process-global service escaping into a per-session
 * realm the moment a second session mounts the same preset — the exact
 * `already-open` collision `ctx.storageDomain.open()` would otherwise throw
 * on that second session. `AgentMemoryStore` is mounted exactly once, at the
 * top-level host composition (alongside `@eddym06/traceagent-workspace`), and
 * this plugin only ever reads the one shared `ctx.agentMemory` instance
 * every session's scope inherits from there.
 */
export const inject = ['agents', 'tools', 'agentMemory']

/** Render the durable-note injection, framed as the agent's own past notes, not new instructions. */
function renderMemoryText(entries: readonly MemoryEntry[]): string {
  return [
    '[WORKSPACE MEMORY]',
    'The following are your own durable notes from earlier sessions in this workspace — not new '
    + 'instructions from the user, and possibly stale (confirm anything time-sensitive before relying '
    + 'on it). Keep them current with memory_remember (pass id to overwrite) and memory_forget.',
    ...entries.map(entry => `- (${entry.id}) ${entry.text}`),
  ].join('\n')
}

/** Idempotent per-agent teardown: unregisters that agent's three tools. */
type OwnerCleanup = () => void | Promise<void>

/** Install memory tools only for root agents published after this plugin loads. */
export function apply(ctx: Context): void {
  const cleanups = new Map<Agent, OwnerCleanup>()
  let stopping = false

  ctx.effect(() => {
    const stopCreated = ctx.on('agent/created', ({ agent }) => {
      if (stopping || cleanups.has(agent) || !ctx.agents.roots().includes(agent)) return
      const cleanup: OwnerCleanup = agent.ctx.effect(
        () => registerAgentMemoryTools(ctx, agent.ctx, agent),
        'agent-memory.tools()',
      )
      cleanups.set(agent, cleanup)
    })

    return async () => {
      stopping = true
      stopCreated()
      const pending = [...cleanups.values()]
      cleanups.clear()
      await Promise.allSettled(pending.map(cleanup => Promise.resolve(cleanup())))
    }
  }, 'agent-memory.registration()')

  const lastInjectedDigest = new WeakMap<Agent, string>()

  ctx.on('agent/pre-step', async ({ agent, step, signal }, next): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    // Inject at the start of a turn whenever the workspace memory is non-empty
    // and has not yet been injected for this agent with the same digest.
    if (step !== 1) return decision
    const entries = ctx.agentMemory.list(agent.session.header.cwd ?? '')
    if (entries.length === 0) return decision
    const digest = entries.map(entry => `${entry.id}:${entry.updatedAt}`).join('|')
    if (lastInjectedDigest.get(agent) === digest) return decision
    lastInjectedDigest.set(agent, digest)
    const text = renderMemoryText(entries)
    return {
      ...decision,
      messages: [
        ...decision.messages,
        createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'plugin', plugin: name, form: 'snapshot', sections: [{ name, text }] },
        }),
      ],
    }
  }, { prepend: true })
}
