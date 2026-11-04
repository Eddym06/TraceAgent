import { useState } from 'react'
import type { Context } from '@eddym06/cordis'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
// The domain's client-namespace pure-type outlet: one import edge delivers
// the `todos` projection-key merge (single source, no consumer-side restated
// declare) and the payload type. Type-only by construction — the outlet is
// free of host value imports, so no host Context merge enters this program.
import type { TodoItem } from '@eddym06/traceagent-tool-todo/client'
import { IconChecklistOutline14, IconChevronDownOutline14, IconChevronUpOutline14, TaskChecklist, TaskProgress } from '@eddym06/traceagent-client-ui-primitives'
import type { TaskChecklistLabels } from '@eddym06/traceagent-client-ui-primitives'
import { NS } from '../locales.ts'
import { useTaskIslandVisible } from './use-task-island-visible.ts'
import css from './TodoPanel.module.css'

export interface TodoPanelProps {
  /** The session's current plan (empty renders nothing) — selected by the dock adapter. */
  todos: readonly TodoItem[]
  /** The dock entry's locale seat, passed down as a plain prop. */
  t: TodoDockProps['t']
  /** The full list is on screen in the chat, so this strip steps aside instead of repeating it. */
  covered?: boolean
}

/** Header summary: "·"-joined per-status counts; zero-count segments are omitted as noise (a non-empty list keeps at least one). */
function progressLabel(todos: readonly TodoItem[], t: TodoPanelProps['t']): string {
  const done = todos.filter(item => item.status === 'completed').length
  const active = todos.filter(item => item.status === 'in_progress').length
  const pending = todos.length - done - active
  // En spaces (U+2002): HTML collapses runs of ASCII spaces, so widening the
  // separator breathing room needs a literal wide space.
  return [
    ...done > 0 ? [t('todo.progress.done', { done })] : [],
    ...active > 0 ? [t('todo.progress.active', { active })] : [],
    ...pending > 0 ? [t('todo.progress.pending', { pending })] : [],
  ].join('\u2002·\u2002')
}

/** Status and list names for assistive technology, in the dock's language. */
function checklistLabels(t: TodoPanelProps['t']): TaskChecklistLabels {
  return {
    list: t('todo.list'),
    statuses: {
      pending: t('todo.status.pending'),
      in_progress: t('todo.status.in_progress'),
      completed: t('todo.status.completed'),
    },
  }
}

/** The plan strip above the composer: a one-line summary that opens into the checklist. */
export function TodoPanel({ todos, t, covered = false }: TodoPanelProps) {
  const [collapsed, setCollapsed] = useState(true)
  if (todos.length === 0) return null
  const done = todos.filter(item => item.status === 'completed').length
  const active = todos.filter(item => item.status === 'in_progress').length

  return (
    <section
      className={css.root}
      data-testid="todo-panel"
      data-complete={done === todos.length || undefined}
      data-covered={covered || undefined}
      aria-hidden={covered || undefined}
      aria-label={t('todo.title')}
    >
      <div className={css.body}>
        <button
          type="button"
          className={css.header}
          tabIndex={covered ? -1 : undefined}
          aria-expanded={!collapsed}
          onClick={() => { setCollapsed(v => !v) }}
        >
          <span className={css.lead} aria-hidden><IconChecklistOutline14 /></span>
          <span className={css.title}>{t('todo.title')}</span>
          <span className={css.progress}>{progressLabel(todos, t)}</span>
          <TaskProgress className={css.bar} done={done} active={active} total={todos.length} label={t('todo.completed', { done, total: todos.length })} />
          <span className={css.chevron} aria-hidden>
            {collapsed ? <IconChevronUpOutline14 /> : <IconChevronDownOutline14 />}
          </span>
        </button>
        {!collapsed && (
          <div className={css.list}>
            <TaskChecklist items={todos} labels={checklistLabels(t)} />
          </div>
        )}
      </div>
    </section>
  )
}

/** Props for the projected todo dock. */
export type TodoDockProps = PropsRuntime<'conversation.input.dock'> & PropsLocale<'conversation'>

/**
 * Renders the current todo projection, or nothing when it is absent. While a goal is showing, the goal strip
 * carries the tasks behind its own chevron, so this strip steps aside instead of repeating them.
 */
export function TodoDock({ useProjection, t }: TodoDockProps) {
  const todos = useProjection('todos')
  const goal = useProjection('goal')
  const covered = useTaskIslandVisible()
  if (goal !== undefined && goal !== null && goal.goal.phase !== 'complete') return null
  return <TodoPanel todos={todos ?? []} t={t} covered={covered} />
}

/** Registers the projected todo dock. */
export const todoDockEntry = {
  name: 'conversation-todo-dock',
  inject: ['slots'],
  apply(ctx: Context): void {
    ctx.slots.inject('conversation.input.dock', () =>
      ctx.slots.register({ name: 'conversation.input.dock', id: 'todo', order: 15, locale: NS }, TodoDock))
  },
}
