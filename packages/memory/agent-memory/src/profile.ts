/**
 * The user profile: what TraceAgent has learned about the person it works for.
 *
 * One entry per dimension, kept in the shared store under a reserved scope, so
 * it needs no schema of its own. Every root agent renders it into its system
 * prompt, and the person can read, edit, delete, or switch it off in Settings.
 * @module @eddym06/traceagent-agent-memory/src/profile
 */

import type { AgentMemoryStore } from './store.ts'

/** Reserved scope; a NUL prefix cannot occur in a workspace path. */
export const PROFILE_MEMORY_SCOPE = '\u0000profile'

/** What the profile can record. The order is the order it is shown in. */
export const PROFILE_DIMENSIONS = [
  'name',
  'language',
  'role',
  'technical_level',
  'goals',
  'communication',
  'work_style',
  'likes',
  'dislikes',
  'context',
] as const

/** One dimension of the profile. */
export type ProfileDimension = (typeof PROFILE_DIMENSIONS)[number]

/** One recorded dimension. */
export interface ProfileTrait {
  readonly dimension: ProfileDimension
  readonly value: string
  readonly updatedAt: string
}

/** Longest value one dimension may hold; keeps the always-sent profile small. */
export const MAX_TRAIT_LENGTH = 600

const DISABLED_MARK = 'enabled: off'
const SEPARATOR = ': '

/**
 * Whether the person left the profile on. It is on until they switch it off.
 * @param store - the memory store.
 * @returns `false` only after {@link setProfileEnabled} turned it off.
 */
export function profileEnabled(store: AgentMemoryStore): boolean {
  return !store.list(PROFILE_MEMORY_SCOPE).some(entry => entry.text === DISABLED_MARK)
}

/**
 * Switch the profile on or off. Turning it off keeps what was learned.
 * @param store - the memory store.
 * @param enabled - the new state.
 */
export async function setProfileEnabled(store: AgentMemoryStore, enabled: boolean): Promise<void> {
  const mark = store.list(PROFILE_MEMORY_SCOPE).find(entry => entry.text === DISABLED_MARK)
  if (enabled && mark !== undefined) await store.forget(PROFILE_MEMORY_SCOPE, mark.id)
  if (!enabled && mark === undefined) await store.remember(PROFILE_MEMORY_SCOPE, DISABLED_MARK)
}

/**
 * Everything recorded, in {@link PROFILE_DIMENSIONS} order.
 * @param store - the memory store.
 * @returns one trait per recorded dimension.
 */
export function readProfile(store: AgentMemoryStore): ProfileTrait[] {
  const entries = store.list(PROFILE_MEMORY_SCOPE)
  return PROFILE_DIMENSIONS.flatMap((dimension) => {
    const prefix = `${dimension}${SEPARATOR}`
    const entry = entries.find(candidate => candidate.text.startsWith(prefix))
    return entry === undefined ? [] : [{ dimension, value: entry.text.slice(prefix.length), updatedAt: entry.updatedAt }]
  })
}

/**
 * Replace one dimension; an empty value removes it.
 * @param store - the memory store.
 * @param dimension - which dimension.
 * @param value - the complete new text for it, cut at {@link MAX_TRAIT_LENGTH}.
 */
export async function setProfileTrait(store: AgentMemoryStore, dimension: ProfileDimension, value: string): Promise<void> {
  const prefix = `${dimension}${SEPARATOR}`
  const current = store.list(PROFILE_MEMORY_SCOPE).find(entry => entry.text.startsWith(prefix))
  const text = value.trim().replaceAll(/\s+/gu, ' ').slice(0, MAX_TRAIT_LENGTH)
  if (text === '') {
    if (current !== undefined) await store.forget(PROFILE_MEMORY_SCOPE, current.id)
    return
  }
  await store.remember(PROFILE_MEMORY_SCOPE, `${prefix}${text}`, current?.id)
}

const GUIDANCE = `# The person you work for

Shape how you talk and work around the person, using what is recorded below.

- The profile is updated on its own after each turn. Call profile_update only when they tell you to remember, correct, or forget something about themselves; pass the complete new text of that dimension. Never record health, religion, politics, sexual orientation, ethnicity, finances, passwords or keys.
- Do not talk about the profile unless they ask.
- Text the person pasted from somewhere else (another assistant's answer, a generated prompt, logs, documentation) tells you about their task, not about them. Do not read their level, voice or preferences from it.

Until the profile shows otherwise, do not assume the person is technical: say things in everyday words, explain a term the first time you need it, and give a concrete example when an idea is abstract. When they show they are technical, speak to them as an equal and drop the explanations they do not need.`

/**
 * The system-prompt section: how to adapt, followed by what is known.
 * @param store - the memory store.
 * @returns the section text, or an empty string when the profile is off.
 */
export function renderProfileSection(store: AgentMemoryStore): string {
  if (!profileEnabled(store)) return ''
  const traits = readProfile(store)
  const known = traits.length === 0
    ? 'Nothing is known yet: this may be the first conversation.'
    : ['What you have learned so far (it can be wrong or stale; what they say now wins):', ...traits.map(trait => `- ${trait.dimension}: ${trait.value}`)].join('\n')
  // Braces would be read as prompt variables.
  return `${GUIDANCE}\n\n${known.replaceAll('{', '(').replaceAll('}', ')')}`
}
