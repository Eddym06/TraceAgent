---
description: "Remote service behind the Memory settings section: lists workspaces and their durable ctx.agentMemory entries, and remembers or forgets one entry for the Settings UI without changing the model-facing memory tools."
kind: "package-reference"
---

# @eddym06/traceagent-host-agent-memory-manager

## Summary

Use `agent-memory-manager` to let the Settings UI read and edit the durable memory of any registered workspace. It exposes the `agentMemoryManager` Remote with four methods: list the workspaces, list one workspace's entries, remember a new entry, and forget one by id. It is a thin Settings-facing face over the same `ctx.agentMemory` store the model uses, and it changes no behavior of the memory tools.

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

Mount it in a Host composition that already provides `ctx.agentMemory` and `ctx.workspaceRegistry`. The Web app mounts it for the Memory section, which calls it through the generated Remote face.

### When to choose it

Choose it when a product surface must manage memory outside an agent turn. The model's own path is [agent-memory](../../memory/agent-memory/README.md), which registers the `memory_remember`, `memory_list`, and `memory_forget` tools; this package never replaces them.

### Minimal configuration

The gateway takes no configuration; mount it as a Host plugin row:

```yaml
- id: agent-memory-manager
  name: '@eddym06/traceagent-host-agent-memory-manager'
```

Its class injects `agentMemory` and `workspaceRegistry`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`AgentMemoryManagerGateway` extends `TypertRemoteService` under the `agentMemoryManager` namespace and marks four methods with `@Remote`. `listWorkspaces` projects `ctx.workspaceRegistry.list()` in registry display order. The other three resolve the workspace first and refuse with `workspace/not-found` when the id is unknown; `rememberEntry` and `forgetEntry` then delegate to `ctx.agentMemory` and translate its capacity, invalid-text, and not-found errors into Remote results.

`src/remote.ts` carries the client-facing contribution by hand in the shape the Typert generator emits. Its file comment records why: the generator path in this checkout fails in its own workspace-manifest lookup for untouched packages too, so regenerating it should reproduce this file byte for byte once that upstream issue is fixed. The module is pure data and carries a coverage exemption for that reason.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [agent-memory](../../memory/agent-memory/README.md) — the durable store and the model-facing memory tools.
- [ui-settings-memory](../../client/ui-settings-memory/README.md) — the section that calls this Remote.
- [Remote BFF](../../api/remotes/README.md) — how the namespace is assembled for the browser.

## Model Experience

None, as the service only exposes Remote methods for the Settings UI and registers no prompt, schema, or result text.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- Every call loads a whole workspace's entries; there is no pagination or search.
- The Remote contribution is hand-written until the generator bug in `workspaceManifest()` is fixed, so a method change must update `src/remote.ts` in the same edit.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No companion is published because the gateway owns no runtime observation of its own: it forwards to `ctx.agentMemory`, and the package's specs assert the Remote refusals and results against a real memory service.

</details>
