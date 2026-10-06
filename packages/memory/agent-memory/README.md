---
description: "A durable, model-writable notebook scoped by workspace: memory_remember, memory_list, and memory_forget, plus the turn-1 context injection, for users and maintainers choosing, configuring, or debugging the package."
kind: "package-reference"
---

# @eddym06/traceagent-agent-memory

English | [Español](README.es.md)

## Summary

Agent memory lets the model keep small notes of its own across sessions, scoped to the workspace it is running in. Ask it to remember a preference, a decision and why it was made, or a project fact that is not obvious from the code — it saves the note with `memory_remember`, and every future session opened in the same workspace sees it again automatically at the start of the conversation, with no need to ask. `memory_list` and `memory_forget` let the model (or you, by asking it to) review and clean up what it has saved. Entries persist as durable KV records over the [storage domain form](../../../docs/subsystems/storage.md), independent of any one session's event log, so they survive restarts and outlive the session that wrote them.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the `agent-memory` plugin (already on by default in the four shipped modes — Ask, Plan, Agent, Creator) and just ask the model to remember something: "remember that I prefer terse replies" or "note that we chose Postgres here because of the existing ops tooling". The model calls `memory_remember` itself; nothing else to configure.

### What gets scoped together

Entries are scoped by the owning session's raw working directory (`header.cwd`); two sessions opened against the same directory share the same notes, and a session with no recorded cwd falls back to one shared scope of its own. This is intentionally the same string-equality notion of "same workspace" already used by [`dsh-session-reference`](../../context/session-reference/README.md) — there is no separate path-canonicalization step.

Each scope holds at most 40 entries of at most 2000 characters each. `memory_remember` without an `id` refuses a new entry past that cap with a stable `capacity_exceeded` code (asking the model to `memory_forget` something first); passing an existing entry's `id` always overwrites it in place regardless of the cap.

### What the model sees

Once per session — at the very first model turn, not on every step — every entry in scope (if any) is injected as one message, explicitly framed as the agent's own past notes rather than new instructions from you, and marked as possibly stale for anything time-sensitive. A workspace with nothing saved yet injects nothing.

<a id="understand-the-implementation"></a>
## Understand the implementation

- [`src/spec.ts`](src/spec.ts) — the `agent_memory` storage-domain spec: one `entries` table keyed by an opaque generated id, each record carrying its scope string, text, and timestamps.
- [`src/store.ts`](src/store.ts) — `AgentMemoryStore` (`ctx.agentMemory`), a small Cordis service over the domain form: `list`/`remember`/`forget`, each scoped explicitly by its caller rather than assuming one active workspace per process. Published from `./store` (a separate entry point from the package's main export) and mounted exactly once, at the top-level host composition — never from inside a per-session agent preset, or a second session mounting the same preset would hit `already-open` the moment it tried to open the domain a second time.
- [`src/tools.ts`](src/tools.ts) — `memory_remember`, `memory_list`, `memory_forget`, registered per live root agent (never for subagents) once the plugin loads. Argument and error schemas: [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-agent-memory).
- [`src/index.ts`](src/index.ts) — the package's main export: registers the three tools for each future root agent and prepends an `agent/pre-step` listener that injects saved entries once, at turn 1 step 1. Loaded per agent preset (safe to load from many presets or many sessions at once, unlike the store above); reads the already-mounted `ctx.agentMemory` rather than mounting it.

Full Cordis surface: [Cross-session agent notebook](../../../docs/subsystems/schedule.md#cross-session-agent-notebook) (documented alongside the related but independent Schedule reminder subsystem, since both live under the same "check in on something later" umbrella in the shipped presets).

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Scoping is exact string equality on the recorded `cwd`, not a canonicalized real path — a symlink to the same directory, or the same directory reached through two different mount points, is treated as two separate workspaces.
- There is no size-based eviction inside the 40-entry cap: once full, `memory_remember` refuses a new entry until something is explicitly forgotten, rather than silently dropping the oldest one.
- Settings UI: `@eddym06/traceagent-client-ui-settings-memory` adds a "Memory" section to Web Settings (right below Plugins) backed by `@eddym06/traceagent-host-agent-memory-manager`, so browsing, adding, editing, and deleting a workspace's notes no longer requires asking the model. Its client bundle currently has to be produced by hand (a small esbuild script reproducing the `window.__ModuleLoader__` wrapper, not the checked-in `tsdown.config.ts`) because this checkout's `pnpm run build:lib:client` hits a pre-existing, unrelated bug in tsdown's own `workspaceManifest()` externals lookup (it also fails on untouched packages such as `@eddym06/traceagent-api-gateway`) — re-run the canonical build once that upstream issue is fixed.

### Dev Note

The store and agent tools are separate entry points: the host mounts one store, and each root-agent composition mounts the tools that read it.
