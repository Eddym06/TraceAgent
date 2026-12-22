/**
 * Agent-scoped memory tools over {@link AgentMemoryStore}: `memory_remember`,
 * `memory_list`, and `memory_forget`.
 * @module @eddym06/traceagent-agent-memory/src/tools
 */

import type { Context } from '@eddym06/cordis'
import type { Agent } from '@eddym06/traceagent-agent'
import { defineTool } from '@eddym06/traceagent-tools'
import type { GenericCallView } from '@eddym06/traceagent-tools'
import {
  AgentMemoryStore,
  GLOBAL_MEMORY_SCOPE,
  MAX_ENTRIES_PER_SCOPE,
  MAX_ENTRY_TEXT_LENGTH,
  MemoryCapacityError,
  MemoryEntryNotFoundError,
  MemoryTextInvalidError,
} from './store.ts'
import type { MemoryEntry } from './store.ts'
import { PROFILE_DIMENSIONS, profileEnabled, setProfileTrait } from './profile.ts'

const ENTRY_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    scope: { type: 'string', required: true, enum: ['workspace', 'global'] },
    text: { type: 'string', required: true },
    createdAt: { type: 'string', required: true },
    updatedAt: { type: 'string', required: true },
  },
} as const

function basicErrorSchema<const C extends string>(code: C) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      code: { type: 'string', required: true, const: code },
      message: { type: 'string', required: true },
    },
  } as const
}

const REMEMBER_ERROR_SCHEMAS = [
  basicErrorSchema('invalid_text'),
  basicErrorSchema('not_found'),
  basicErrorSchema('capacity_exceeded'),
  basicErrorSchema('internal_error'),
] as const

const REMEMBER_OUTPUT_SCHEMA = { oneOf: [ENTRY_VIEW_SCHEMA, ...REMEMBER_ERROR_SCHEMAS] } as const
const LIST_OUTPUT_SCHEMA = { type: 'array', items: ENTRY_VIEW_SCHEMA } as const
const FORGET_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
    deleted: { type: 'boolean', required: true },
  },
} as const

const REMEMBER_DESCRIPTION =
  'Save or update one durable note, kept across sessions and automatically re-shown to you at the start of '
  + 'every future session — you do not need to repeat it yourself. There are two notebooks. scope "workspace" '
  + '(default) is for this project: decisions and why, constraints, non-obvious facts, and what the user '
  + 'proposed or what is in progress, so that other sessions here have the context. scope "global" is shared by '
  + 'every workspace: the lasting preferences of the user, facts about their machine or environment, and rules that '
  + 'apply everywhere. Use it for what is worth remembering beyond this conversation and judge for yourself '
  + 'what that is, as the user will rarely say so. Do not use it for anything already recorded in the '
  + `repository or derivable from it. Keep text short and self-contained (at most ${String(MAX_ENTRY_TEXT_LENGTH)} `
  + 'characters); prefer several short entries over one long one. Pass id (from memory_list) to overwrite '
  + `an existing entry in place instead of creating a new one. Each notebook holds at most ${String(MAX_ENTRIES_PER_SCOPE)} `
  + 'entries; delete one with memory_forget before adding another once full.'

/** Line appended to a successful save: makes the model tell the user what was saved and how to undo it. */
const REMEMBER_CONFIRMATION = (id: string): string =>
  `Saved. In your reply, tell the user in one line what you saved. They can undo it by asking you to forget it (memory_forget id ${id}).`

const LIST_DESCRIPTION =
  'List the durable memory entries of the global notebook and of the current workspace (each entry says which), '
  + 'most recently updated first, each with the exact id memory_remember and memory_forget expect. Memories are also shown to you '
  + 'automatically at the start of a session, so call this mainly to get exact ids to update or delete.'

const FORGET_DESCRIPTION =
  'Delete one durable memory entry by the exact id from memory_remember or memory_list. An id that does '
  + 'not exist (already deleted, or from a different workspace; global entries are found too) returns deleted: false rather than an error.'

const PROFILE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { saved: { type: 'boolean', required: true } },
} as const

/** Pure generic pending card. */
function present(title: string, kind: 'read' | 'other', rawInput?: unknown): GenericCallView {
  return { card: 'generic', title, kind, ...rawInput === undefined ? {} : { rawInput } }
}

type NotebookKind = 'workspace' | 'global'

function entryView(
  entry: MemoryEntry,
  scope: NotebookKind,
): { id: string; scope: NotebookKind; text: string; createdAt: string; updatedAt: string } {
  return { id: entry.id, scope, text: entry.text, createdAt: entry.createdAt, updatedAt: entry.updatedAt }
}

/** Stable error for failures not safe to expose. */
function internalError(): { code: 'internal_error'; message: string } {
  return { code: 'internal_error', message: 'The memory operation failed.' }
}

/**
 * Register the memory and profile tools in one exact agent scope, scoped by the
 * session's raw `header.cwd` (empty string when the session records none —
 * every such session shares that one scope).
 * @param ctx - Context owning the memory store.
 * @param toolCtx - Exact agent-scoped context receiving the definitions.
 * @param agent - Exact live owner whose session's cwd selects the scope.
 * @param onSaved - Called after each successful `memory_remember`, so the owner can stop prompting for a note.
 * @returns Idempotent aggregate disposer for the three registrations.
 */
export function registerAgentMemoryTools(ctx: Context, toolCtx: Context, agent: Agent, onSaved?: () => void): () => void {
  const disposers: Array<() => void> = []
  const scope = (): string => agent.session.header.cwd ?? ''
  const store = (): AgentMemoryStore => ctx.agentMemory
  const scopeOf = (kind: NotebookKind): string => kind === 'global' ? GLOBAL_MEMORY_SCOPE : scope()
  /** Notebook holding `id`: workspace first, then global; `undefined` when neither does. */
  const ownerOf = (id: string): NotebookKind | undefined => {
    if (store().list(scope()).some(entry => entry.id === id)) return 'workspace'
    if (store().list(GLOBAL_MEMORY_SCOPE).some(entry => entry.id === id)) return 'global'
    return undefined
  }

  try {
    disposers.push(toolCtx.tools.register(defineTool({
      name: 'memory_remember',
      description: REMEMBER_DESCRIPTION,
      parameters: {
        text: { type: 'string', required: true, description: 'The note to save.' },
        id: { type: 'string', description: 'An existing entry id (from memory_list) to overwrite instead of creating a new one.' },
        scope: { type: 'string', enum: ['workspace', 'global'], description: 'Notebook for a new entry: workspace (default) or global. Ignored when id is given.' },
      },
      output: {
        schema: REMEMBER_OUTPUT_SCHEMA,
        render: (_args, value) => [
          { type: 'text', text: JSON.stringify(value) },
          ...'text' in value ? [{ type: 'text' as const, text: REMEMBER_CONFIRMATION(value.id) }] : [],
        ],
      },
      presentCall: args => present(`Remember: ${args.text.slice(0, 60)}`, 'other', args),
      async execute(args) {
        try {
          const kind: NotebookKind = args.id === undefined ? args.scope ?? 'workspace' : ownerOf(args.id) ?? 'workspace'
          const saved = entryView(await store().remember(scopeOf(kind), args.text, args.id), kind)
          onSaved?.()
          return saved
        } catch (error: unknown) {
          if (error instanceof MemoryTextInvalidError) return { code: 'invalid_text', message: error.message } as const
          if (error instanceof MemoryEntryNotFoundError) return { code: 'not_found', message: error.message } as const
          if (error instanceof MemoryCapacityError) return { code: 'capacity_exceeded', message: error.message } as const
          return internalError()
        }
      },
    })))

    disposers.push(toolCtx.tools.register(defineTool({
      name: 'memory_list',
      description: LIST_DESCRIPTION,
      parameters: {},
      output: { schema: LIST_OUTPUT_SCHEMA, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      presentCall: () => present('List memory', 'read'),
      execute() {
        return Promise.resolve([
          ...store().list(GLOBAL_MEMORY_SCOPE).map(entry => entryView(entry, 'global')),
          ...store().list(scope()).map(entry => entryView(entry, 'workspace')),
        ])
      },
    })))

    disposers.push(toolCtx.tools.register(defineTool({
      name: 'memory_forget',
      description: FORGET_DESCRIPTION,
      parameters: {
        id: { type: 'string', required: true, description: 'Entry id from memory_remember or memory_list.' },
      },
      output: { schema: FORGET_OUTPUT_SCHEMA, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      presentCall: args => present(`Forget memory entry ${args.id}`, 'other', args),
      async execute(args) {
        const kind = ownerOf(args.id)
        return { id: args.id, deleted: kind === undefined ? false : await store().forget(scopeOf(kind), args.id) }
      },
    })))

    disposers.push(toolCtx.tools.register(defineTool({
      name: 'profile_update',
      description: 'Record what you have learned about the person you work for. Writes one dimension of their profile, replacing its text; an empty value removes it. The profile is shown to you in every future conversation and they can read and edit it in Settings.',
      parameters: {
        dimension: { type: 'string', required: true, enum: PROFILE_DIMENSIONS, description: 'Which part of the profile.' },
        value: { type: 'string', required: true, description: 'The complete new text for it, short and factual, merged with what was there.' },
      },
      output: {
        schema: PROFILE_OUTPUT_SCHEMA,
        render: (_args, value) => [{ type: 'text', text: value.saved ? 'Profile updated.' : 'The person switched the profile off; nothing was recorded.' }],
      },
      presentCall: args => present(`Profile: ${args.dimension}`, 'other', args),
      async execute(args) {
        if (!profileEnabled(store())) return { saved: false }
        await setProfileTrait(store(), args.dimension, args.value)
        return { saved: true }
      },
    })))
  } catch (error) {
    for (const dispose of disposers) dispose()
    throw error
  }

  return () => {
    for (const dispose of disposers) dispose()
  }
}
