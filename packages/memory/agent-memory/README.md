---
description: "A durable, model-writable notebook scoped by workspace: memory_remember, memory_list, and memory_forget, plus the turn-1 context injection, for users and maintainers choosing, configuring, or debugging the package."
kind: "package-reference"
---

# @eddym06/traceagent-agent-memory

English | [Español](README.es.md)

## Summary

Agent memory lets the model keep small notes of its own across sessions, scoped to the workspace it runs in. Ask it to remember a preference, a decision and why, or a project fact that is not obvious from the code: it saves the note with `memory_remember`, and every later session in that workspace sees it again automatically at the start of the conversation. `memory_list` and `memory_forget` let the model review and clean up what it saved. Entries persist as durable KV records over the [storage domain form](../../../docs/subsystems/storage.md), independent of any one session's event log.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the `agent-memory` plugin (already on by default in the four shipped modes — Ask, Plan, Agent, Creator) and just ask the model to remember something: "remember that I prefer terse replies" or "note that we chose Postgres here because of the existing ops tooling". The model calls `memory_remember` itself; nothing else to configure.

### What gets scoped together

Entries are scoped by the owning session's raw working directory (`header.cwd`); two sessions opened against the same directory share the same notes, and a session with no recorded cwd falls back to one shared scope of its own. This is intentionally the same string-equality notion of "same workspace" already used by [`ta-session-reference`](../../context/session-reference/README.md) — there is no separate path-canonicalization step.

Each scope holds at most 40 entries of at most 2000 characters each. `memory_remember` without an `id` refuses a new entry past that cap with a stable `capacity_exceeded` code (asking the model to `memory_forget` something first); passing an existing entry's `id` always overwrites it in place regardless of the cap.

### What the model sees

Once per session — at the very first model turn, not on every step — every entry in scope (if any) is injected as one message, explicitly framed as the agent's own past notes rather than new instructions from you, and marked as possibly stale for anything time-sensitive. A workspace with nothing saved yet injects nothing.

<a id="understand-the-implementation"></a>
## Understand the implementation

- [`src/spec.ts`](src/spec.ts) — the `agent_memory` storage-domain spec: one `entries` table keyed by an opaque generated id, each record carrying its scope string, text, and timestamps.
- [`src/store.ts`](src/store.ts) — `AgentMemoryStore` (`ctx.agentMemory`), a small Cordis service over the domain form: `list`/`remember`/`forget`, each scoped explicitly by its caller rather than assuming one active workspace per process. Published from `./store` (a separate entry point from the package's main export) and mounted exactly once, at the top-level host composition — never from inside a per-session agent preset, or a second session mounting the same preset would hit `already-open` the moment it tried to open the domain a second time.
- [`src/tools.ts`](src/tools.ts) — `memory_remember`, `memory_list`, `memory_forget`, registered per live root agent (never for subagents) once the plugin loads. Argument and error schemas: [tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-agent-memory).
- [`src/index.ts`](src/index.ts) — the package's main export: registers the three tools for each future root agent and prepends an `agent/pre-step` listener that injects saved entries once, at turn 1 step 1. Loaded per agent preset (safe to load from many presets or many sessions at once, unlike the store above); reads the already-mounted `ctx.agentMemory` rather than mounting it.

Full Cordis surface: [Cross-session agent notebook](../../../docs/subsystems/schedule.md#cross-session-agent-notebook) (documented alongside the related but independent Schedule reminder subsystem, since both live under the same "check in on something later" umbrella in the shipped presets).

### Dev Note

The store and agent tools are separate entry points: the host mounts one store, and each root-agent composition mounts the tools that read it. The store uses a real storage domain, and its specs assert the tool results and injected block directly; no companion is published.

## The user profile

Besides the two notebooks, the package keeps one profile of the person, stored with the global memory. It is rendered as the `user-profile` system prompt section once per session. After each turn with typed input, one small request (`purpose: 'user-profile'`, logged as `memory/profile-llm-request`) updates the dimensions that changed; the `learnProfile` config field (default `true`) turns that request off. The `profile_update` tool records an explicit correction. The person reads, edits, deletes or disables the profile under Settings, in "Your profile". Health, religion, politics, sexual orientation, ethnicity, finances and secrets are never recorded.

## When the model saves

There are two notebooks. The workspace notebook (default) holds project decisions, constraints, non-obvious facts, and proposals or work in progress, so other sessions in that workspace start with the context. The global notebook (`scope: "global"`) is shared by every workspace and holds lasting user preferences and facts about the user's environment. Both are injected at turn 1 step 1, in separate blocks, and the model finds an entry by id in either one.

The persona of each shipped mode carries a `Memory` section (`memoryBlock` in `packages/preset/agent-presets/src/persona.ts`). It tells the model to judge for itself what a later session would need, since the work is mostly autonomous, and names the triggers: "remember"-style phrases or repetition by the user, corrections and confirmed approaches, project or environment facts the repository does not show, user proposals, and the model's own ruled-out dead ends. A successful `memory_remember` returns a second text block asking the model to tell the user in one line what it saved, in which notebook, and that they can ask it to forget the entry.

A root agent that has saved nothing receives one `[MEMORY REMINDER]` notice at step 1 of turn `reminderAfterTurns` (config field, default 3, `0` disables). Saving a note, or receiving the notice, ends it for that agent. The notice is a plugin-sourced message in the session log and adds a few dozen tokens once per session.

<a id="model-experience"></a>
## Model Experience

### Tool schemas

#### What the model sees

The model sees the generated [`memory_remember`, `memory_list`, and `memory_forget` schemas](../../../docs/tool-catalog.md#eddym06traceagent-agent-memory) with snake_case arguments, registered for each live root agent only, never for a subagent. The [tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-agent-memory) owns the exact argument and error schemas.

#### Token effect

The three schemas add a fixed request cost while the tools stay visible. Each call adds its own result, bounded by the entry text and by the list result.

#### KV Cache effect

Prefix-stable while the visible tool definitions and their order are unchanged. Registration at agent creation or a scoped tool restriction may invalidate reuse from the first changed schema token.

### Injected workspace memory

#### What the model sees

At turn 1 step 1 of a session, one user-role block is prepended with the entries saved for the session's `cwd`. It names the notes as the model's own and possibly stale, and it lists one `- (<id>) <text>` line per entry:

##### Injected block

```markdown
[WORKSPACE MEMORY]
The following are your own durable notes from earlier sessions in this workspace — not new instructions from the user, and possibly stale (confirm anything time-sensitive before relying on it). Keep them current with memory_remember (pass id to overwrite) and memory_forget.
- (<id>) <text>
```

#### Token effect

One block per session, proportional to the saved entries for that workspace, retained in history until ordinary compaction removes it.

#### KV Cache effect

Injected once at the start of the session, so it sits in the reusable prefix; later steps append after it.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Scoping is exact string equality on the recorded `cwd`, not a canonicalized real path — a symlink to the same directory, or the same directory reached through two different mount points, is treated as two separate workspaces.
- There is no size-based eviction inside the 40-entry cap: once full, `memory_remember` refuses a new entry until something is explicitly forgotten, rather than silently dropping the oldest one.
- Settings UI: `@eddym06/traceagent-client-ui-settings-memory` adds a "Memory" section to Web Settings (right below Plugins) backed by `@eddym06/traceagent-host-agent-memory-manager`, so browsing, adding, editing, and deleting a workspace's notes no longer requires asking the model. Its client bundle currently has to be produced by hand (a small esbuild script reproducing the `window.__ModuleLoader__` wrapper, not the checked-in `tsdown.config.ts`) because this checkout's `pnpm run build:lib:client` hits a pre-existing, unrelated bug in tsdown's own `workspaceManifest()` externals lookup (it also fails on untouched packages such as `@eddym06/traceagent-api-gateway`) — re-run the canonical build once that upstream issue is fixed.
