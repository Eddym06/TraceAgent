/**
 * Model-facing task list. The first call creates the list; later calls change only what changed
 * (update a status, add a task, remove a task). Each call appends a `todo/write` snapshot of the
 * resulting list to the calling agent's session; replay is last-write-wins, and UIs render from
 * session events. A non-agent caller has no owning list and is rejected. Named exports preserve
 * loader injection metadata.
 * @module @eddym06/traceagent-tool-todo
 */

import type { Context } from '@eddym06/cordis'
import z from '@eddym06/schemastery'
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import type { Agent, PreStepDecision } from '@eddym06/traceagent-agent'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { MessageSource } from '@eddym06/traceagent-llm'
import type { UserMessage } from '@eddym06/traceagent-session'
import { defineTool } from '@eddym06/traceagent-tools'
import type { PostToolDecision, ToolExecution } from '@eddym06/traceagent-tools'
// Type-only: resolves the optional ctx.settings service declaration.
import type {} from '@eddym06/traceagent-settings'
import type { TodoItem } from './types.ts'
// Type-only: resolves the required ctx.sessionProjections service declaration.
import type {} from '@eddym06/traceagent-session-projection'
// The `todos` projection-key declaration lives in src/types.ts (its one home);
// this re-export projects the type face onto the package root AND keeps the
// module edge in the emitted index.d.ts, so aggregate programs consuming the
// declarations still receive the SessionProjectionMap merge.
export type * from './types.ts'

export const name = 'tool-todo'
export const inject = ['tools', 'sessionProjections']

/** The valid {@link TodoItem} statuses, as a runtime set for input narrowing. */
const STATUSES = ['pending', 'in_progress', 'completed'] as const

/** Model-facing todo tool configuration. */
export interface Config {
  /**
   * Required deployment choice for whether several todos may be `in_progress` at once. True suits
   * agents that run work concurrently — subagents, background commands, workflow fan-out — and the
   * description then instructs the model to mark every actively worked task. False restores the
   * single-active discipline: the description asks for exactly one, and a call marking more is
   * rejected.
   */
  allowParallelInProgress: boolean
  /**
   * Tool calls without a `todo_write` after which a list that still has unfinished tasks earns one
   * reminder; `0` turns the reminder off (default {@link DEFAULT_STALE_AFTER_CALLS}). A user may
   * override it at runtime in the `todo-reminder` settings namespace.
   */
  staleAfterCalls?: number
  /**
   * Reminders in a row the model may ignore before it is left alone until its next `todo_write` or user
   * message (default {@link DEFAULT_MAX_STALE_REMINDERS}); `0` also turns the reminder off.
   */
  maxStaleReminders?: number
}

/** Calls without a todo update before the first stale-list reminder. */
export const DEFAULT_STALE_AFTER_CALLS = 8
/** Reminders the model may ignore in a row. */
export const DEFAULT_MAX_STALE_REMINDERS = 2

/** Settings namespace carrying the stale-list reminder a user owns. */
export const TODO_REMINDER_SETTINGS_NAMESPACE = 'todo-reminder'

/** The stale-list reminder fields a user owns; the same two fields as {@link Config}, never `allowParallelInProgress`. */
export interface TodoReminderSettings {
  /** Calls without a todo update before a reminder; `0` is off. */
  staleAfterCalls: number
  /** Reminders in a row before the model is left alone; `0` is off. */
  maxStaleReminders: number
}

/** Schema of the `todo-reminder` settings section. */
export const TODO_REMINDER_SETTINGS_SCHEMA: z<TodoReminderSettings> = z.object({
  staleAfterCalls: z.number().step(1).min(0).default(DEFAULT_STALE_AFTER_CALLS),
  maxStaleReminders: z.number().step(1).min(0).default(DEFAULT_MAX_STALE_REMINDERS),
})

/** Schemastery configuration for the todo tool consumer. */
export const Config: z<Config> = z.object({
  allowParallelInProgress: z.boolean().required(),
  staleAfterCalls: z.number().step(1).min(0).default(DEFAULT_STALE_AFTER_CALLS),
  maxStaleReminders: z.number().step(1).min(0).default(DEFAULT_MAX_STALE_REMINDERS),
})

/**
 * Check one reminder count: a non-negative integer.
 * @param key - config or settings key being validated.
 * @param value - the configured number.
 * @returns the number.
 * @throws when the number is not an integer of at least 0.
 */
function checkCount(key: string, value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`tool-todo: invalid ${key} ${value} — must be an integer >= 0`)
  }
  return value
}

/**
 * Validate a whole reminder section.
 * @param settings - the section to check.
 * @returns the same section.
 * @throws when either count is not an integer of at least 0.
 */
function checkReminder(settings: TodoReminderSettings): TodoReminderSettings {
  checkCount('staleAfterCalls', settings.staleAfterCalls)
  checkCount('maxStaleReminders', settings.maxStaleReminders)
  return settings
}

/** The `{kind:'plugin'}` source stamped on the reminder; an unlabeled context would render as a user prompt. */
const PLUGIN_SOURCE: MessageSource = { kind: 'plugin', plugin: 'tool-todo' }

/** What one agent did since its last list update. */
interface StaleState {
  /** Other tool calls since the last `todo_write` or reminder. */
  calls: number
  /** Reminders delivered since the last `todo_write` or user message. */
  reminders: number
}

/**
 * The reminder text: how long the list has been still, and which tasks are open.
 * @param calls - tool calls since the last update.
 * @param open - tasks that are not completed.
 * @returns the model-visible text.
 */
function staleReminder(calls: number, open: readonly TodoItem[]): string {
  const active = open.filter(todo => todo.status === 'in_progress')
  const named = (active.length > 0 ? active : open.slice(0, 1))
    .map(todo => `${todo.id ?? '?'} "${todo.content}"`)
    .join(', ')
  return `Your todo list has not changed in ${calls} tool calls and still has unfinished tasks (${active.length > 0 ? 'in progress' : 'next'}: ${named}). `
    + 'Update it now with todo_write: mark what you finished as completed and the next task as in_progress, or add or remove tasks if the plan changed. '
    + 'Keep it current as you work instead of leaving the updates for the end.'
}

const DESCRIPTION_HEAD =
  'Keep a structured task list for the current work. Create it ONCE with `todos` (one concrete '
  + 'step per item) before you start multi-step work. After that never resend the list: change only '
  + 'what changed with `update` (by task id, for example mark `t2` completed), `add` tasks you '
  + 'discover (optionally `after` an id) and `remove` tasks that are no longer needed. Every call '
  + 'returns the current list with the id of each task. Passing `todos` again replaces the whole '
  + 'list and cannot be combined with `update`, `add` or `remove`. '

const DESCRIPTION_PARALLEL =
  'Mark every task being actively worked '
  + '`in_progress` — several at once when work genuinely runs in parallel (e.g. '
  + 'concurrent subagents or background commands), one for sequential work; while '
  + 'work remains, at least one task should be `in_progress`. '

const DESCRIPTION_SINGLE =
  'Keep AT MOST ONE task `in_progress` at a '
  + 'time; while work remains, exactly one active task should be `in_progress`. '

const DESCRIPTION_TAIL =
  'Mark a task '
  + '`completed` the moment it is done (do not batch completions), and allow no '
  + '`in_progress` task only once all work is complete. Skip the list for trivial '
  + 'single-step tasks. Statuses: `pending` (not started), `in_progress` (being '
  + 'worked on now), `completed` (finished).'

/**
 * The model-facing description for one activation. The active-status clause is the only part that
 * varies, because it is the only instruction the parallel policy changes.
 * @param allowParallel - whether several todos may be `in_progress` at once.
 * @returns the composed tool description.
 */
function describe(allowParallel: boolean): string {
  return DESCRIPTION_HEAD
    + (allowParallel ? DESCRIPTION_PARALLEL : DESCRIPTION_SINGLE)
    + DESCRIPTION_TAIL
}

/** A task the model creates: its text and, optionally, where it starts. */
interface NewTask {
  content: string
  status?: string
  after?: string
}

/** One change to an existing task. */
interface TaskUpdate {
  id: string
  content?: string
  status?: string
}

/** The model-supplied arguments of one `todo_write` call, already schema-checked. */
interface TodoArgs {
  todos?: NewTask[]
  add?: NewTask[]
  update?: TaskUpdate[]
  remove?: string[]
}

/** The list after one call and the short lines that say what changed. */
interface TodoChange {
  todos: TodoItem[]
  changes: string[]
}

const ID_PATTERN = /^t(\d+)$/

/**
 * The next free task id: one past the highest numeric id in the list, so ids are never reused
 * while a task that carries a lower one is still listed.
 * @param todos - the current list.
 * @returns a fresh `t<number>` id.
 */
function nextId(todos: readonly TodoItem[]): string {
  let highest = 0
  for (const todo of todos) {
    const match = ID_PATTERN.exec(todo.id ?? '')
    if (match !== null) highest = Math.max(highest, Number(match[1]))
  }
  return `t${highest + 1}`
}

/**
 * Validate and trim one task's text.
 * @param content - model-supplied text.
 * @returns the trimmed text.
 * @throws when the text is empty after trimming.
 */
function cleanContent(content: string): string {
  const trimmed = content.trim()
  if (trimmed.length === 0) throw new Error('invalid todo: `content` must be a non-empty string')
  return trimmed
}

/**
 * Narrow a model-supplied status; an absent one starts the task as `pending`.
 * @param status - model-supplied status, already checked against the enum by the registry.
 * @returns the status.
 */
function cleanStatus(status: string | undefined): TodoItem['status'] {
  return (status ?? 'pending') as TodoItem['status']
}

/**
 * Check the whole list against the value constraints the parameter schema cannot express: unique
 * content, and at most one `in_progress` task unless the deployment allows parallel work.
 * @param todos - the resulting list.
 * @param allowParallel - whether several tasks may be `in_progress` at once.
 * @throws when a constraint fails.
 */
function checkList(todos: readonly TodoItem[], allowParallel: boolean): void {
  const seen = new Set<string>()
  let active = 0
  for (const todo of todos) {
    if (seen.has(todo.content)) throw new Error(`invalid todos: duplicate content ${JSON.stringify(todo.content)}`)
    seen.add(todo.content)
    if (todo.status === 'in_progress') active++
  }
  if (!allowParallel && active > 1) throw new Error(`invalid todos: at most one task may be in_progress (got ${active})`)
}

/**
 * Build a list from scratch: every task gets a fresh id.
 * @param tasks - the model-supplied tasks, in order.
 * @returns the new list.
 */
function createList(tasks: readonly NewTask[]): TodoChange {
  const todos: TodoItem[] = []
  for (const task of tasks) {
    todos.push({ id: nextId(todos), content: cleanContent(task.content), status: cleanStatus(task.status) })
  }
  return { todos, changes: [`created ${todos.length} task${todos.length === 1 ? '' : 's'}`] }
}

/**
 * Index of the task with `id`.
 * @param todos - the list being edited.
 * @param id - the model-supplied id.
 * @returns the position of the task.
 * @throws naming the ids that do exist, so the model can retry.
 */
function indexOfId(todos: readonly TodoItem[], id: string): number {
  const index = todos.findIndex(todo => todo.id === id)
  if (index === -1) {
    const known = todos.map(todo => todo.id).join(', ')
    throw new Error(`unknown task id ${JSON.stringify(id)}; the current ids are: ${known}`)
  }
  return index
}

/**
 * Apply removals, updates and additions, in that order, to a copy of the list.
 * @param current - the list before the call.
 * @param args - the model-supplied changes.
 * @returns the resulting list and what changed.
 * @throws when an id is unknown.
 */
function editList(current: readonly TodoItem[], args: TodoArgs): TodoChange {
  const todos = current.map(todo => ({ ...todo }))
  const changes: string[] = []
  for (const id of args.remove ?? []) {
    todos.splice(indexOfId(todos, id), 1)
    changes.push(`removed ${id}`)
  }
  for (const change of args.update ?? []) {
    const todo = todos[indexOfId(todos, change.id)] as TodoItem
    if (change.content !== undefined) todo.content = cleanContent(change.content)
    if (change.status !== undefined) todo.status = change.status as TodoItem['status']
    changes.push(`updated ${change.id}`)
  }
  for (const task of args.add ?? []) {
    const added: TodoItem = { id: nextId(todos), content: cleanContent(task.content), status: cleanStatus(task.status) }
    todos.splice(task.after === undefined ? todos.length : indexOfId(todos, task.after) + 1, 0, added)
    changes.push(`added ${added.id}`)
  }
  return { todos, changes }
}

/**
 * Resolve one call into the resulting list.
 * @param current - the list before the call, or `null` when none exists in this turn.
 * @param args - the model-supplied arguments.
 * @param allowParallel - whether several tasks may be `in_progress` at once.
 * @returns the resulting list and what changed.
 * @throws when the call mixes a full list with edits, makes no change, edits a list that does not exist,
 *   or leaves a list that breaks the constraints.
 */
function resolveCall(current: readonly TodoItem[] | null, args: TodoArgs, allowParallel: boolean): TodoChange {
  const editing = args.add !== undefined || args.update !== undefined || args.remove !== undefined
  if (args.todos !== undefined && editing) {
    throw new Error('send either `todos` (the whole list) or `update`/`add`/`remove` (changes), not both')
  }
  if (args.todos === undefined && !editing) {
    throw new Error('nothing to do: send `todos` to create the list, or `update`, `add` or `remove` to change it')
  }
  let result: TodoChange
  if (args.todos !== undefined) {
    result = createList(args.todos)
  } else {
    if (current === null || current.length === 0) {
      throw new Error('there is no task list yet: create it first by sending `todos`')
    }
    result = editList(current, args)
  }
  checkList(result.todos, allowParallel)
  return result
}

/**
 * The text the model reads back: the counts, then one line per task with its id and status.
 * @param todos - the resulting list.
 * @param changes - what the call changed.
 * @returns the model-visible result.
 */
function renderList(todos: readonly TodoItem[], changes: readonly string[]): string {
  const count = (status: TodoItem['status']): number => todos.filter(todo => todo.status === status).length
  const mark = { pending: ' ', in_progress: '>', completed: 'x' } as const
  const head = `Todo list (${changes.join(', ')}): ${count('completed')} completed, ${count('in_progress')} in progress, ${count('pending')} pending.`
  return [head, ...todos.map(todo => `${todo.id ?? '?'} [${mark[todo.status]}] ${todo.content}`)].join('\n')
}

/** Wire payload schema of the `todos` projection (whole list or pre-first-write null). */
const todosProjectionSchema: ZodType<TodoItem[] | null> = zod.union([
  zod.array(zod.object({
    id: zod.string().optional(),
    content: zod.string(),
    status: zod.union([zod.literal('pending'), zod.literal('in_progress'), zod.literal('completed')]),
  })),
  zod.null(),
])

const STATUS_PARAMETER = {
  type: 'string',
  enum: [...STATUSES],
  description: 'pending (not started) | in_progress (now) | completed (done).',
} as const

/**
 * Register the `todo_write` tool on `ctx.tools` and the `todos` unit on
 * `ctx.sessionProjections`.
 * @param ctx - registrant context carrying the tool and session-projection registries.
 * @param config - deployment's explicit todo policy.
 */
export function apply(ctx: Context, config: Config): void {
  const allowParallel = config.allowParallelInProgress
  // The composition entry is the base layer; a user override in the `todo-reminder` namespace replaces it
  // at runtime. Read through `source()` at every call so a committed change applies to the next one.
  const entry = checkReminder({
    staleAfterCalls: config.staleAfterCalls ?? DEFAULT_STALE_AFTER_CALLS,
    maxStaleReminders: config.maxStaleReminders ?? DEFAULT_MAX_STALE_REMINDERS,
  })
  let source: () => TodoReminderSettings = () => entry
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, TODO_REMINDER_SETTINGS_NAMESPACE, TODO_REMINDER_SETTINGS_SCHEMA, entry, {
      validate: value => void checkReminder(value),
      setSource: (current) => { source = current },
      // Nothing is derived from the counts: `observe` is the only reader.
      onChange: () => {},
    })
  })

  const stale = new WeakMap<Agent, StaleState>()
  /**
   * Count one call of an agent and return the reminder to deliver, when its list has gone stale.
   * @param exec - the finished call.
   * @returns the reminder, or `undefined` when none is due.
   */
  function observe(exec: ToolExecution): UserMessage | undefined {
    // A direct `ctx.tools.execute()` caller has no model to remind and no list to read.
    const agent = exec.agent
    if (agent === undefined) return undefined
    if (exec.name === 'todo_write') {
      stale.delete(agent)
      return undefined
    }
    const { staleAfterCalls, maxStaleReminders } = source()
    if (staleAfterCalls === 0 || maxStaleReminders === 0) return undefined
    const open = (ctx.sessionProjections.stateOf(agent.session, 'todos') ?? []).filter(todo => todo.status !== 'completed')
    if (open.length === 0) {
      stale.delete(agent)
      return undefined
    }
    const state = stale.get(agent) ?? { calls: 0, reminders: 0 }
    stale.set(agent, state)
    state.calls++
    if (state.calls < staleAfterCalls || state.reminders >= maxStaleReminders) return undefined
    const calls = state.calls
    state.calls = 0
    state.reminders++
    return createUserMessage({
      content: [{ type: 'text', text: staleReminder(calls, open) }],
      source: { ...PLUGIN_SOURCE, form: 'notice', summary: `todo list stale after ${calls} calls` },
    })
  }

  // Observe and enrich, never veto: delegate first so a later listener can still block or replace, then fold the
  // reminder onto whatever came back; `additionalContexts` rides both decision kinds.
  ctx.on('tools/post-execute', async (exec, _result, next): Promise<PostToolDecision> => {
    const reminder = observe(exec)
    const downstream = await next()
    if (reminder === undefined) return downstream
    const additionalContexts = [reminder, ...downstream.additionalContexts ?? []]
    return downstream.kind === 'block'
      ? { kind: 'block', feedback: downstream.feedback, additionalContexts }
      : { ...downstream, additionalContexts }
  })

  // A user message starts a new stretch of work; earlier reminders were answered for.
  ctx.on('agent/pre-step', ({ agent, messages }, next): Promise<PreStepDecision> => {
    if (messages.some(message => message.source.kind === 'user')) stale.delete(agent)
    return next()
  })
  // Standing-plan fold: latest whole todo/write list, cleared by the next
  // turn/start (turn/end keeps the finished checklist visible); null before the
  // first write or after a later turn begins; every other event returns the
  // same state reference.
  ctx.sessionProjections.register<'todos', TodoItem[] | null>({
    key: 'todos',
    stateSchema: todosProjectionSchema,
    init: () => null,
    apply: (state, event) => {
      if (event.type === 'todo/write') return event.data.todos
      if (event.type === 'turn/start') return null
      return state
    },
    wire: { viewSchema: todosProjectionSchema, view: state => state },
    stateVersion: 3,
  })
  ctx.tools.register(defineTool({
    name: 'todo_write',
    description: describe(allowParallel),
    parameters: {
      todos: {
        type: 'array',
        description: 'Create the task list, or replace it entirely. Use once at the start; never to change a status.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            content: { type: 'string', required: true, description: 'What the task is — a short imperative line.' },
            status: { ...STATUS_PARAMETER, description: 'Defaults to pending.' },
          },
        },
      },
      update: {
        type: 'array',
        description: 'Change existing tasks by id: usually just a new status.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: 'Task id from the list, for example t2.' },
            status: STATUS_PARAMETER,
            content: { type: 'string', description: 'New text, only when the task itself changed.' },
          },
        },
      },
      add: {
        type: 'array',
        description: 'Add tasks you discovered. They go at the end unless `after` names a task id.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            content: { type: 'string', required: true, description: 'What the task is — a short imperative line.' },
            status: { ...STATUS_PARAMETER, description: 'Defaults to pending.' },
            after: { type: 'string', description: 'Insert right after the task with this id.' },
          },
        },
      },
      remove: {
        type: 'array',
        description: 'Ids of tasks that are no longer needed.',
        items: { type: 'string' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          todos: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                content: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: [...STATUSES] },
              },
            },
          },
          changes: { type: 'array', required: true, items: { type: 'string' } },
          counts: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              pending: { type: 'integer', required: true },
              inProgress: { type: 'integer', required: true },
              completed: { type: 'integer', required: true },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderList(value.todos, value.changes) }],
    },
    execute(args, exec) {
      if (!exec.agent) {
        // The list is per-agent-session state; a non-agent caller (no owning
        // session) has nowhere to write it. Reject rather than silently no-op.
        throw new Error('todo_write requires an owning agent session')
      }
      const current = ctx.sessionProjections.stateOf(exec.agent.session, 'todos') ?? null
      const { todos, changes } = resolveCall(current, args as TodoArgs, allowParallel)
      exec.agent.session.append('todo/write', { todos })
      const count = (status: TodoItem['status']): number => todos.filter(t => t.status === status).length
      return Promise.resolve({
        todos: todos.map(todo => ({ ...todo.id === undefined ? {} : { id: todo.id }, content: todo.content, status: todo.status })),
        changes,
        counts: {
          pending: count('pending'),
          inProgress: count('in_progress'),
          completed: count('completed'),
        },
      })
    },
    presentCall: args => ({ card: 'generic', title: 'Update todo list', kind: 'other', rawInput: args }),
  }))
}
