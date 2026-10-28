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
  MAX_ENTRIES_PER_SCOPE,
  MAX_ENTRY_TEXT_LENGTH,
  MemoryCapacityError,
  MemoryEntryNotFoundError,
  MemoryTextInvalidError,
} from './store.ts'
import type { MemoryEntry } from './store.ts'

const ENTRY_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true },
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
  'Save or update one durable note for the current workspace, kept across sessions and automatically '
  + 're-shown to you at the start of every future session opened in this same workspace — you do not '
  + 'need to repeat it yourself. Use it for facts worth remembering beyond this conversation: a '
  + 'standing preference, a decision and why it was made, a constraint, or a fact about this project '
  + 'that is not obvious from the code or git history. Do not use it for anything already recorded in '
  + `the repository or derivable from it. Keep text short and self-contained (at most ${String(MAX_ENTRY_TEXT_LENGTH)} `
  + 'characters); prefer several short entries over one long one. Pass id (from memory_list) to overwrite '
  + `an existing entry in place instead of creating a new one. Each workspace holds at most ${String(MAX_ENTRIES_PER_SCOPE)} `
  + 'entries; delete one with memory_forget before adding another once full.'

const LIST_DESCRIPTION =
  'List every durable memory entry saved for the current workspace, most recently updated first, each '
  + 'with the exact id memory_remember and memory_forget expect. Memories are also shown to you '
  + 'automatically at the start of a session, so call this mainly to get exact ids to update or delete.'

const FORGET_DESCRIPTION =
  'Delete one durable memory entry by the exact id from memory_remember or memory_list. An id that does '
  + 'not exist (already deleted, or from a different workspace) returns deleted: false rather than an error.'

/** Pure generic pending card. */
function present(title: string, kind: 'read' | 'other', rawInput?: unknown): GenericCallView {
  return { card: 'generic', title, kind, ...rawInput === undefined ? {} : { rawInput } }
}

function entryView(entry: MemoryEntry): { id: string; text: string; createdAt: string; updatedAt: string } {
  return { id: entry.id, text: entry.text, createdAt: entry.createdAt, updatedAt: entry.updatedAt }
}

/** Stable error for failures not safe to expose. */
function internalError(): { code: 'internal_error'; message: string } {
  return { code: 'internal_error', message: 'The memory operation failed.' }
}

/**
 * Register all three memory tools in one exact agent scope, scoped by the
 * session's raw `header.cwd` (empty string when the session records none —
 * every such session shares that one scope).
 * @param ctx - Context owning the memory store.
 * @param toolCtx - Exact agent-scoped context receiving the definitions.
 * @param agent - Exact live owner whose session's cwd selects the scope.
 * @returns Idempotent aggregate disposer for the three registrations.
 */
export function registerAgentMemoryTools(ctx: Context, toolCtx: Context, agent: Agent): () => void {
  const disposers: Array<() => void> = []
  const scope = (): string => agent.session.header.cwd ?? ''
  const store = (): AgentMemoryStore => ctx.agentMemory

  try {
    disposers.push(toolCtx.tools.register(defineTool({
      name: 'memory_remember',
      description: REMEMBER_DESCRIPTION,
      parameters: {
        text: { type: 'string', required: true, description: 'The note to save.' },
        id: { type: 'string', description: 'An existing entry id (from memory_list) to overwrite instead of creating a new one.' },
      },
      output: { schema: REMEMBER_OUTPUT_SCHEMA, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      presentCall: args => present(`Remember: ${args.text.slice(0, 60)}`, 'other', args),
      async execute(args) {
        try {
          return entryView(await store().remember(scope(), args.text, args.id))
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
      presentCall: () => present('List workspace memory', 'read'),
      execute() {
        return Promise.resolve(store().list(scope()).map(entryView))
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
        return { id: args.id, deleted: await store().forget(scope(), args.id) }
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
