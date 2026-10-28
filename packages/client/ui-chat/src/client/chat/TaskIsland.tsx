import { createContext, useContext, useEffect, useState } from 'react'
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

const SECOND_MS = 1000
const HOUR_MS = 3_600_000

/**
 * Elapsed time as `m:ss`, or `h:mm:ss` from one hour.
 * @param ms - elapsed milliseconds; a negative value counts as zero.
 * @returns the clock text.
 */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / SECOND_MS)
  const seconds = String(total % 60).padStart(2, '0')
  const minutes = Math.floor(total / 60) % 60
  if (ms >= HOUR_MS) return `${String(Math.floor(total / 3600))}:${String(minutes).padStart(2, '0')}:${seconds}`
  return `${String(minutes)}:${seconds}`
}

/**
 * Milliseconds since `startedAt`, refreshed every second until `endedAt` fixes it.
 * @param startedAt - epoch ms the work began; absent while unknown.
 * @param endedAt - epoch ms the work ended; absent while it still runs.
 * @returns the elapsed milliseconds, or `undefined` when the start is unknown.
 */
function useElapsed(startedAt: number | undefined, endedAt: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  const running = startedAt !== undefined && endedAt === undefined
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, SECOND_MS)
    return () => { clearInterval(timer) }
  }, [running])
  if (startedAt === undefined) return undefined
  return (endedAt ?? now) - startedAt
}

type TaskIslandProps = PropsLocale<'chat'> & {
  readonly todos: readonly TaskChecklistItem[]
  /** Epoch ms the Turn began; the island times the work from here. */
  readonly startedAt?: number | undefined
  /** Epoch ms the Turn ended; the timer stops there. */
  readonly endedAt?: number | undefined
  /** True while the Turn's process rows are open: the island steps aside so they own the space. */
  readonly recessed: boolean
}

/**
 * A compact card under the activity pill: the plan with a progress bar, collapsible, whose rows
 * tick off as the agent completes them. It fades out while the reader opens the process below.
 */
export function TaskIsland({ todos, recessed, startedAt, endedAt, t }: TaskIslandProps): ReactNode {
  const [collapsed, setCollapsed] = useState(false)
  const elapsed = useElapsed(startedAt, endedAt)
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
        {elapsed !== undefined && <span className={css.timer} data-timer>{formatElapsed(elapsed)}</span>}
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
