import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { IconChevronDownOutline14, TaskChecklist, TaskProgress } from '@eddym06/traceagent-client-ui-primitives'
import type { TaskChecklistItem, TaskChecklistLabels } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
// Type-only: merges the `todos` projection key into SessionProjectionMap for useProjection.
import type {} from '@eddym06/traceagent-tool-todo/client'
import css from './TaskIsland.module.css'

/** The agent's current task list and the one Turn it belongs to. */
export interface TaskIslandState {
  /** The session's `todos` projection: absent while loading or unsupported, `null` before the first write. */
  readonly todos: readonly TaskChecklistItem[] | null | undefined
  /** Key of the newest `turn-process` node; only that Turn shows the list. */
  readonly turnKey: string | undefined
}

/** Carries the task list from the chat view to the Turn that owns it without re-rendering every row. */
export const TaskIslandContext = createContext<TaskIslandState>({ todos: undefined, turnKey: undefined })

/** The list this Turn may show, or an empty list when the Turn is not the newest one. */
export function useTurnTasks(turnKey: string): readonly TaskChecklistItem[] {
  const state = useContext(TaskIslandContext)
  if (state.turnKey !== turnKey || state.todos === null || state.todos === undefined) return NONE
  return state.todos
}

const NONE: readonly TaskChecklistItem[] = []

type TaskIslandProps = PropsLocale<'chat'> & {
  readonly todos: readonly TaskChecklistItem[]
  /** True while the Turn's process rows are open: the island steps aside so they own the space. */
  readonly recessed: boolean
}

/**
 * A compact card under the activity pill: the plan with a progress bar, collapsible, whose rows
 * tick off as the agent completes them. It fades out while the reader opens the process below.
 */
export function TaskIsland({ todos, recessed, t }: TaskIslandProps): ReactNode {
  const [collapsed, setCollapsed] = useState(false)
  if (todos.length === 0) return null
  const done = todos.filter(item => item.status === 'completed').length
  const labels: TaskChecklistLabels = {
    list: t('tasks.list'),
    statuses: {
      pending: t('tasks.status.pending'),
      in_progress: t('tasks.status.in_progress'),
      completed: t('tasks.status.completed'),
    },
  }
  const progress = t('tasks.progress', { done, total: todos.length })
  return (
    <section
      className={css.island}
      data-task-island
      data-recessed={recessed || undefined}
      data-collapsed={collapsed || undefined}
      data-complete={done === todos.length || undefined}
      aria-hidden={recessed || undefined}
    >
      <button
        type="button"
        className={css.header}
        aria-expanded={!collapsed}
        aria-label={t('tasks.toggle')}
        tabIndex={recessed ? -1 : undefined}
        onClick={() => { setCollapsed(value => !value) }}
      >
        <span className={css.title}>{t('tasks.title')}</span>
        <span className={css.count}>{progress}</span>
        <TaskProgress className={css.bar} done={done} total={todos.length} label={progress} />
        <IconChevronDownOutline14 className={css.chevron} />
      </button>
      <div className={css.body}>
        <div className={css.bodyInner}>
          <div className={css.scroll}>
            <TaskChecklist items={todos} labels={labels} />
          </div>
        </div>
      </div>
    </section>
  )
}
