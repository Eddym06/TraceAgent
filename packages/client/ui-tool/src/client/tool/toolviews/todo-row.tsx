import { IconChecklistOutline14 } from '@eddym06/traceagent-client-ui-primitives'
import type { Context } from '@eddym06/cordis'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { planSummary, type PlanItemLike } from './plan-summary.ts'

type TodoRowProps = ToolCallViewProps & PropsLocale<'conversation'>

function isItem(value: unknown): value is PlanItemLike {
  return typeof value === 'object' && value !== null
}

/**
 * The row's summary split at the ellipsis boundary: `text` truncates, `extra`
 * is the parallel-active count that must not, so a narrow row never clips the
 * one part that says several tasks are running.
 */
interface RowSummary {
  text: string
  extra: number
}

/** The items of one change list, tolerating a missing or mistyped field in model JSON. */
function itemsOf(value: unknown): PlanItemLike[] {
  return Array.isArray(value) ? value.filter(isItem) : []
}

/**
 * Summary of a call that changes the list instead of sending it: how many tasks were completed,
 * started, otherwise edited, added or removed. Null when the call names no change.
 */
function changeSummary(args: { update?: unknown; add?: unknown; remove?: unknown }, t: TodoRowProps['t']): RowSummary | null {
  const updates = itemsOf(args.update)
  const completed = updates.filter(item => item.status === 'completed').length
  const started = updates.filter(item => item.status === 'in_progress').length
  const counted: { key: Parameters<TodoRowProps['t']>[0]; count: number }[] = [
    { key: 'todo.change.completed', count: completed },
    { key: 'todo.change.started', count: started },
    { key: 'todo.change.edited', count: updates.length - completed - started },
    { key: 'todo.change.added', count: itemsOf(args.add).length },
    { key: 'todo.change.removed', count: Array.isArray(args.remove) ? args.remove.length : 0 },
  ]
  const parts = counted.filter(part => part.count > 0)
  if (parts.length === 0) return null
  return { text: parts.map(part => t(part.key, { count: part.count })).join(' · '), extra: 0 }
}

function summarize(argsRaw: string, t: TodoRowProps['t']): RowSummary | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  } catch {
    // Mid-stream truncation or malformed model JSON: fall back to the generic summary.
    return null
  }
  // Valid JSON with invalid todo fields (null root, non-array todos, null items —
  // a rejected tool/call retains such args verbatim): same generic fallback.
  if (typeof parsed !== 'object' || parsed === null) return null
  const todos = (parsed as { todos?: unknown }).todos
  if (todos === undefined) return changeSummary(parsed, t)
  if (!Array.isArray(todos) || !todos.every(isItem)) return null
  const { done, total, activeContent, activeExtra } = planSummary(todos)
  const head = t('todo.completed', { done, total })
  return {
    text: activeContent === null ? head : `${head} · ${activeContent}`,
    extra: activeExtra,
  }
}

/** Summarizes a plan update without presenting a cancelled call as completed. */
export function TodoRow({ toolName, block, inspect, t }: TodoRowProps) {
  const model = toolRowModel(toolName, block)
  const argsRaw = ('kind' in block ? block.call?.argsRaw : block.argsRaw) ?? ''
  const summary = summarize(argsRaw, t) ?? { text: model.summary, extra: 0 }
  return (
    <ToolRow
      t={t}
      variant={model.variant}
      toolName={toolName}
      icon={<IconChecklistOutline14 />}
      title={t('todo.rowTitle')}
      summary={summary.text}
      summarySuffix={summary.extra > 0 ? `+${summary.extra}` : null}
      bodyRaw={model.bodyRaw}
      output={model.output}
      errorSummary={model.errorSummary}
      state={model.state}
      inspect={inspect}
    />
  )
}

/** Registers the todo conversation row. */
export const todoToolview = {
  name: 'todo-toolview',
  inject: ['slots'],
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({ name: 'tool.call.toolview', key: 'todo_write', locale: NS }, TodoRow))
  },
}
