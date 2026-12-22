/**
 * Durable, agent-writable notebook scoped by workspace (the owning session's
 * raw `header.cwd`), surfaced as three tools (`memory_remember`, `memory_list`,
 * `memory_forget`) and re-injected as context at the start of every session
 * opened in the same workspace.
 * @module @eddym06/traceagent-agent-memory
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import type { Agent, PreStepDecision } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-llm'
import { GLOBAL_MEMORY_SCOPE } from './store.ts'
import type { MemoryEntry } from './store.ts'
import { registerAgentMemoryTools } from './tools.ts'
import { renderProfileSection } from './profile.ts'
import type {} from '@eddym06/traceagent-system-prompt'
import type {} from '@eddym06/traceagent-session'
import { learnProfile } from './learner.ts'

export {
  AgentMemoryStore, GLOBAL_MEMORY_SCOPE, MAX_ENTRIES_PER_SCOPE, MAX_ENTRY_TEXT_LENGTH,
  MemoryCapacityError, MemoryEntryNotFoundError, MemoryTextInvalidError,
} from './store.ts'
export type { MemoryEntry } from './store.ts'
export { registerAgentMemoryTools } from './tools.ts'
export {
  MAX_TRAIT_LENGTH, PROFILE_DIMENSIONS, PROFILE_MEMORY_SCOPE, profileEnabled, readProfile,
  renderProfileSection, setProfileEnabled, setProfileTrait,
} from './profile.ts'
export type { ProfileDimension, ProfileTrait } from './profile.ts'
export { learnProfile, parseProfileUpdates } from './learner.ts'
export type { ProfileLlmRequestEventData } from './learner.ts'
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
export const inject = ['agents', 'tools', 'agentMemory', 'systemPrompt', 'llm']

/** Render the durable-note injection, framed as the agent's own past notes, not new instructions. */
function renderMemoryText(globalEntries: readonly MemoryEntry[], workspaceEntries: readonly MemoryEntry[]): string {
  const section = (title: string, entries: readonly MemoryEntry[]): string[] =>
    entries.length === 0 ? [] : [title, ...entries.map(entry => `- (${entry.id}) ${entry.text}`)]
  return [
    '[MEMORY]',
    'The following are your own durable notes from earlier sessions — not new '
    + 'instructions from the user, and possibly stale (confirm anything time-sensitive before relying '
    + 'on it). Keep them current with memory_remember (pass id to overwrite) and memory_forget.',
    ...section('Global notes (apply in every workspace):', globalEntries),
    ...section('Workspace notes (this project only):', workspaceEntries),
  ].join('\n')
}

/** Plugin config. */
export interface Config {
  /**
   * Turn from which a root agent that has not saved any note receives the one-time
   * reminder to consider saving one; `0` turns the reminder off. Three lets a session
   * show whether it contains a correction or a project fact before the model is nudged.
   */
  reminderAfterTurns: number
  /** Whether a small model request after each typed turn keeps the user profile current. */
  learnProfile: boolean
}

export const Config: z<Config> = z.object({
  reminderAfterTurns: z.number().step(1).min(0).default(3),
  learnProfile: z.boolean().default(true),
})

/** The reminder text; delivered at most once per agent. */
const REMINDER_TEXT = [
  '[MEMORY REMINDER]',
  'You have not saved any workspace note in this session. If the user has corrected you, confirmed a non-obvious approach, '
  + 'or you learned a project fact the repository does not show, save it now with memory_remember and tell the user in one line. '
  + 'If nothing applies, ignore this; it is shown once.',
].join('\n')

/**
 * Collect what the person types and learn from it as soon as the model first
 * answers: the route is logged by then, and a long turn does not delay it.
 * @param ctx - context holding the model service and the store.
 * @param agent - the root agent to follow.
 * @returns the disposer, which also cancels a running request.
 */
function watchTurns(ctx: Context, agent: Agent): () => void {
  const owner = new AbortController()
  let typed: string[] = []
  const stop = ctx.on('session/event', (session, event) => {
    if (session.id !== agent.session.id) return
    if (event.type === 'user/message' && event.data.source.kind === 'user') {
      typed.push(...event.data.content.flatMap(part => part.type === 'text' ? [part.text] : []))
    }
    else if ((event.type === 'assistant/message' || event.type === 'turn/end') && typed.length > 0) {
      const batch = typed
      typed = []
      // Never part of the turn: a failure only leaves the profile as it was.
      // Deferred: the log refuses an append while this one is being published.
      void Promise.resolve().then(() => learnProfile(ctx, session, batch, owner.signal)).catch((error: unknown) => {
        ctx.logger.warn(`agent-memory: profile learning failed: ${String(error)}`)
      })
    }
  })
  return () => {
    owner.abort()
    stop()
  }
}

/** Directly after the persona, which it qualifies. */
const PROFILE_SECTION_ORDER = 10

/** Per-agent reminder state. */
interface ReminderState {
  /** Whether this agent completed a successful memory_remember. */
  saved: boolean
  /** Whether the reminder was already delivered. */
  reminded: boolean
}

/** Idempotent per-agent teardown: unregisters that agent's three tools. */
type OwnerCleanup = () => void | Promise<void>

/** Install memory tools only for root agents published after this plugin loads. */
export function apply(ctx: Context, config: Config): void {
  const cleanups = new Map<Agent, OwnerCleanup>()
  const reminders = new WeakMap<Agent, ReminderState>()
  const reminderState = (agent: Agent): ReminderState => {
    const state = reminders.get(agent) ?? { saved: false, reminded: false }
    reminders.set(agent, state)
    return state
  }
  let stopping = false

  ctx.effect(() => {
    const stopCreated = ctx.on('agent/created', ({ agent }) => {
      if (stopping || cleanups.has(agent) || !ctx.agents.roots().includes(agent)) return
      const cleanup: OwnerCleanup = agent.ctx.effect(() => {
        const disposeTools = registerAgentMemoryTools(ctx, agent.ctx, agent, () => { reminderState(agent).saved = true })
        // Rendered once per conversation: a profile update mid-session must not
        // rewrite the system prompt and lose the provider's cached prefix.
        let section: string | undefined
        const disposeSection = agent.ctx.systemPrompt.section({
          name: 'user-profile',
          order: PROFILE_SECTION_ORDER,
          text: () => section ??= renderProfileSection(ctx.agentMemory),
        })
        const stopLearning = config.learnProfile && ctx.agentMemory.learnProfile ? watchTurns(ctx, agent) : () => {}
        return () => {
          stopLearning()
          disposeSection()
          disposeTools()
        }
      }, 'agent-memory.tools()')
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

  ctx.on('agent/pre-step', async ({ agent, turn, step, signal }, next): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    // Inject at the start of a turn whenever the workspace memory is non-empty
    // and has not yet been injected for this agent with the same digest.
    if (step !== 1) return decision
    const added: UserMessage[] = []
    const globalEntries = ctx.agentMemory.list(GLOBAL_MEMORY_SCOPE)
    const entries = ctx.agentMemory.list(agent.session.header.cwd ?? '')
    const digest = [...globalEntries, ...entries].map(entry => `${entry.id}:${entry.updatedAt}`).join('|')
    if (digest !== '' && lastInjectedDigest.get(agent) !== digest) {
      lastInjectedDigest.set(agent, digest)
      const text = renderMemoryText(globalEntries, entries)
      added.push(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'plugin', plugin: name, form: 'snapshot', sections: [{ name, text }] },
      }))
    }
    const state = reminderState(agent)
    if (
      config.reminderAfterTurns > 0
      && turn >= config.reminderAfterTurns
      && !state.saved
      && !state.reminded
      && ctx.agents.roots().includes(agent)
    ) {
      state.reminded = true
      added.push(createUserMessage({
        content: [{ type: 'text', text: REMINDER_TEXT }],
        source: { kind: 'plugin', plugin: name, form: 'notice', summary: 'memory reminder' },
      }))
    }
    return added.length === 0 ? decision : { ...decision, messages: [...decision.messages, ...added] }
  }, { prepend: true })
}
