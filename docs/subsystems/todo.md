# Todo

English | [中文](todo.zh.md)

The durable todo vocabulary owned by [`@eddym06/traceagent-tool-todo`](../../packages/todo/tool-todo/README.md). The model-facing tool replaces one agent session's whole list; the package also owns the event declaration, replay projection, and invariant companion. Tool behavior and configuration are on the [package README](../../packages/todo/tool-todo/README.md).

Source: [`packages/todo/tool-todo/src/types.ts`](../../packages/todo/tool-todo/src/types.ts)

## `TodoItem` — one list entry

```ts type-equiv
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
interface TodoItem {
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
```

## Durable event and invariant

The package declaration-merges `todo/write: { todos: TodoItem[] }` into `SessionEventMap`. The event is log-only and carries the complete replacement list; the generated [persistence catalog](../persistence-catalog.md#todowrite--log-only) records its declaration site. The package's invariant companion validates existing and newly announced sessions in one pass, then tracks committed turn boundaries incrementally so every live `todo/write` is checked before append without rescanning the log.
