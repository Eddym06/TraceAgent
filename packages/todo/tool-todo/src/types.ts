/**
 * Pure types of the todo domain: the ONE home of the `todos` projection-key
 * declaration plus its payload types, free of this package's host-side value
 * imports (dsh-tools, zod). Two namespace projections serve it — `./types`
 * for host consumers, `./client/types` (the browser half-entry's re-export)
 * for client aggregates — with zero content duplication.
 *
 * @module @eddym06/traceagent-tool-todo/types
 */

/**
 * One entry in an agent's todo list — the unit of the `todo/write`
 * snapshot declared by this package.
 *
 * Each write still carries the whole resulting list (last-write-wins on
 * replay), but the model changes it by task id, so an entry keeps a stable
 * identity for the life of the list. Deliberately minimal: an id, a
 * human-readable `content` line and a three-state `status`. No priority or
 * `activeForm`.
 */
export interface TodoItem {
  /**
   * Stable id the model uses to change this task (`t1`, `t2`, …). Absent only in
   * snapshots written before tasks could be changed by id.
   */
  id?: string | undefined
  /** What this task is — a short imperative line shown in the UI. */
  content: string
  /** Lifecycle state. `in_progress` marks a task being worked now; parallel work may mark several. */
  status: 'pending' | 'in_progress' | 'completed'
}

declare module '@eddym06/traceagent-session/types' {
  interface SessionEventMap {
    /** Whole-list snapshot; latest write wins on replay. Log-only UI state; never derived history. */
    'todo/write': { todos: TodoItem[] }
  }
}

declare module '@eddym06/traceagent-session-projection/types' {
  interface SessionProjectionStateMap {
    todos: TodoItem[] | null
  }
  interface SessionProjectionMap {
    /**
     * The agent's current whole todo list (the latest `todo/write` snapshot),
     * or `null` before the first write. Whole-value rule: every `todo/write`
     * carries the complete replacement list, so the fold is last-wins.
     */
    todos: TodoItem[] | null
  }
}
