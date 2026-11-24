---
description: "The model-facing todo_write tool over the TraceAgent session log: creating a list once and changing it by task id, per-session ownership, and the todos projection, for users and maintainers choosing, configuring, or debugging the tool."
kind: "package-reference"
---

# @eddym06/traceagent-tool-todo

English | [中文](README.zh.md)

## Summary

`tool-todo` gives the agent a structured task list to plan with: break multi-step work into concrete tasks, mark the task you are working on, and check tasks off as they finish. The list survives across turns and reopened sessions, so the agent and the UI always see the latest plan. One configuration flag allows several tasks in progress at once. Use it wherever an agent should keep a visible task list; the agent creates the list once and then changes only what changed, by task id, and only the owning agent session can change it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Use this package when you want the agent to maintain a visible task list while it works: plan multi-step work, show what is active, and record completion. Mounting it with the parallelism flag is the only setup; the agent then updates the list through its own planning tool whenever the plan changes.

### When to choose it

Choose it when one agent session should own the task list — the common shape for planning tools. Avoid it when several agents must share one list: the list belongs to one agent. It needs an agent session to exist at all; automation-only surfaces that never run an agent cannot use it.

### Minimal configuration

`allowParallelInProgress` is required with no default: a composition that omits it fails at load, and a non-boolean value is rejected. Set `true` for agents that may run work concurrently (subagents, background commands, workflow fan-out) and `false` for the single-active discipline.

```yaml
- name: '@eddym06/traceagent-tool-todo'
  config:
    allowParallelInProgress: true
```

| Field | Default | Meaning |
|---|---|---|
| `allowParallelInProgress` | required | Whether several todos may be `in_progress` at once; also selects the active-status clause of the model description |
| `staleAfterCalls` | `8` | Tool calls without a `todo_write`, while a task is unfinished, before the model gets one reminder; `0` turns the reminder off |
| `maxStaleReminders` | `2` | Reminders the model may ignore in a row before it is left alone until its next `todo_write` or user message; `0` turns the reminder off |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-todo) is the exhaustive source for the accepted fields. A count that is not an integer of at least 0 fails at load.

### Keeping the list current

Models tend to write the plan once and update it only at the end. The package counts the calls an agent makes after its last `todo_write` while at least one task is not completed. When the count reaches `staleAfterCalls` it adds one notice to that call's result: how many calls the list has been still, the task in progress, and the instruction to mark finished work `completed` and the next task `in_progress`. A `todo_write` restarts the count and the ignored-reminder tally; a user message does too, and a list with every task completed, or none, is never reminded. After `maxStaleReminders` reminders in a row the model is left alone.

Users can change both numbers at runtime in Settings, under Plugins, in the **Plan reminder** card (settings namespace `todo-reminder`). A saved value overrides the composition value for the next call; resetting a field returns to the composition value. The reminder is advisory: it never blocks a call or edits the list.

### What each call does

The first call sends `todos`, the list to create; each task gets an id (`t1`, `t2`, …). Later calls send only what changed: `update` (a new status or text, by id), `add` (new tasks, at the end or `after` an id) and `remove` (ids). Sending `todos` again replaces the whole list and cannot be combined with the other three. Each task is a short description plus a status of `pending`, `in_progress`, or `completed`. A successful call returns the counts and every task with its id, so the model always knows the ids — `Todo list (<changes>): <completed> completed, <inProgress> in progress, <pending> pending.` — and the UI shows the new plan. Calls fail visibly when a task description is empty or duplicated, when an id is unknown (the error names the ids that exist), when there is no list yet in the turn, when nothing is asked, or — when parallel work is disabled — when more than one task is marked in progress.

### Single owner

The task list belongs to the one agent session that created it — subagents and other agents each keep their own list, and there is no way to share a list between agents. A call from outside an agent session is rejected, so the agent learns the update failed instead of silently writing nowhere. If you need a list shared across agents, this package does not provide it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the tool and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The tool is built on four commitments:

- **Changes by id, log-backed state.** The model sends only the change; the tool reads the current list from the `todos` projection and appends a `todo/write` snapshot of the whole resulting list to the event-sourced session log, so durability, replay, and resume reconstruction come from the log rather than a service.
- **Single owner.** The list belongs to the calling agent session; there is no shared or swarm scope, and non-agent callers are rejected.
- **Deployment policy, not a coded rule.** `allowParallelInProgress` is a required composition choice because the tool cannot observe runtime concurrency; the durable-log invariant deliberately stays silent on the active count so a log written under one policy still replays under another.
- **Validation keeps the logged snapshot honest.** Schema-level rejection of unknown keys and `execute`-level rejection of empty or duplicate content keep the durable snapshot equal to what the model believes it wrote.

The [todo_write tool Agent Note](../../../.agents/notes/archived/feature/2026-06-29-todo-write-tool.md) records the original design and alternatives; the [parallel in-progress Agent Note](../../../.agents/notes/archived/feature/2026-07-26-todo-parallel-in-progress.md) records the policy decision.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` schema, tool registration, `todos` projection unit |
| [`src/types.ts`](src/types.ts) | The one home of the `todos` projection-key declaration and its payload types |
| [`src/client.ts`](src/client.ts) | Client-namespace re-export of the types outlet |
| [`src/invariant.ts`](src/invariant.ts) | Invariant companion: validates durable whole-list snapshots and open-turn ownership |

### Export shape

The plugin is a function/namespace plugin: it exports `name` / `inject` / `apply` and no default export. A stray `export default` would make the Loader's `unwrapExports` collapse the module and drop `inject` (see [postmortem 0001](../../../docs/postmortem/0001-acp-default-export-drops-inject.md)).

### Session projection

When the composition mounts `ctx.sessionProjections` ([`@eddym06/traceagent-session-projection`](../../session/session-projection/README.md)), this package registers the `todos` unit on an injected child: the projection is the standing plan — the latest whole `todo/write` list, `null` before the first write, cleared when the next turn starts while `turn/end` keeps the finished checklist visible. The key merges into `SessionProjectionMap` here; carriers serve the value on the history tail page and the `session/projection` push frame. Compositions without the registry are unaffected; see [src/index.ts](src/index.ts) for the unit registration.

### Durable-log invariant

The invariant companion registers on `ctx.invariants`, validates existing and newly announced sessions once, and then advances a committed per-session turn trace for live appends. It rejects malformed entries, empty or duplicated content, unknown statuses, and any durable `todo/write` outside an open turn; core session treats declaration-merged events generically, while this producing package owns todo-specific rules. It deliberately says nothing about how many items are `in_progress`, because that is the tool's per-deployment policy, not a durable-data rule.

### Call mechanics

Each call validates the submitted list against the schema, rejects incoherent input, and on success appends the full snapshot as a `todo/write` session event and returns the new counts; the current list is always the most recent `todo/write` in the log (last-write-wins on replay). See [src/index.ts](src/index.ts) for the exact validation and append steps.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the session subsystem to the generated catalogs and the decision records behind the tool.

- [Todo subsystem](../../../docs/subsystems/todo.md) — the `todo/write` event payload, ownership rules, and `TodoItem`.
- [todo group map](../README.md) — the sibling group page and its package table.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-todo) — the `todo_write` schema the model receives.
- [Generated configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-todo) — every accepted config field and its source declaration.
- [todo_write tool Agent Note](../../../.agents/notes/archived/feature/2026-06-29-todo-write-tool.md) — the original design, alternatives, and dropped fields.
- [parallel in-progress Agent Note](../../../.agents/notes/archived/feature/2026-07-26-todo-parallel-in-progress.md) — why the active-count cap is a deployment policy.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`todo_write` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-todo): an object with four optional arrays — `todos`, `update`, `add` and `remove` — where a task's `status` is `pending`, `in_progress`, or `completed`. The description is the composed create-once-then-change instruction whose active-status clause follows `allowParallelInProgress`.

#### Token effect

Fixed schema cost on every request where the tool is visible; the description and schema are stable for a given configuration.

#### KV Cache effect

Prefix-stable while the definition and visibility are unchanged. Plugin lifecycle or scoped restrictions may invalidate reuse from this schema.

### Tool-call history and result

#### What the model sees

Each assistant tool call retains only the change in its arguments. Success returns `Todo list (<changes>): <completed> completed, <inProgress> in progress, <pending> pending.` followed by one `<id> [<mark>] <content>` line per task. Stable failures are ``Error: invalid todo: `content` must be a non-empty string``, `Error: unknown task id "<id>"; the current ids are: <ids>`, `Error: there is no task list yet: create it first by sending \`todos\``, `Error: invalid todos: duplicate content "<content>"`, `Error: todo_write requires an owning agent session`, and — only where the deployment set `allowParallelInProgress: false` — `Error: invalid todos: at most one task may be in_progress (got <n>)`. The full `todo/write` session event is UI and replay state, not a second model message.

#### Token effect

Token growth scales with every full list the model submits, and those call arguments remain until compaction. The result itself is small and fixed-shape.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Stale-list reminder

#### What the model sees

When the list goes stale, the result of the call that reached the threshold carries one plugin notice: `Your todo list has not changed in <n> tool calls and still has unfinished tasks (in progress: <id> "<content>"). Update it now with todo_write: mark what you finished as completed and the next task as in_progress, or add or remove tasks if the plan changed. Keep it current as you work instead of leaving the updates for the end.` With no task in progress the parenthesis reads `next: <id> "<content>"`. The notice is a logged `user/message` with source `{ kind: 'plugin', plugin: 'tool-todo', form: 'notice' }`.

#### Token effect

About 60 tokens per reminder, at most `maxStaleReminders` per stretch of work; zero when the model keeps its list current.

#### KV Cache effect

Append-only, like every notice; it follows the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the tool is a poor fit. They are current package constraints, not a task backlog.

- **Single-owner scope only** — the list belongs to the one calling agent session; subagent, shared, and swarm scopes are a deliberate cut, and a non-agent caller is rejected.
- **The item shape is deliberately minimal** — `id`, `content` and three-state `status`; no priority or active-form fields. `id` is absent only in snapshots written before tasks could be changed by id.
- **The list lasts one turn** — the `todos` projection clears at the next `turn/start`, so a change in a later turn is rejected until the model creates a list again. There is no read-back tool; every call returns the list.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

#### Future: cross-agent and shared lists

The single-owner scope is a deliberate cut, and cross-agent or shared lists remain a separate future design: they would need per-item log deltas and explicit scope selection, and would change the model-visible contract. No design exists yet.

</details>
