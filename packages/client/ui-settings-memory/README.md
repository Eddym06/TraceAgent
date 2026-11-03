---
description: "Workspace memory management in Web Settings: pick a workspace, then list, add, edit, and delete the durable notes the model keeps for it."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-settings-memory

## Summary

Use `ui-settings-memory` to review and curate what a workspace remembers. It adds a Memory section to Web Settings, directly below Plugins, where the user picks a workspace and sees the durable notes the model wrote for it with their update times. From there the user adds a note, edits one in place, or deletes it after confirming. Every call goes through the `agentMemoryManager` Remote, and a failed read or write shows its reason with retry.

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

The section appears in Settings for every composition that mounts this plugin together with the `agentMemoryManager` Remote. A workspace has to be registered with `ctx.workspaceRegistry` before it can be picked; with no workspaces the section says so instead of showing an empty list.

### When to choose it

Choose it when users need to correct or prune what the model remembers. To let the model write and read memory itself, mount [agent-memory](../../memory/agent-memory/README.md); this section manages the same entries through a Remote and changes no tool behavior.

### Minimal configuration

This plugin accepts no configuration; mount it as a client plugin row:

```yaml
- id: ui-settings-memory
  name: '@eddym06/traceagent-client-ui-settings-memory'
```

It injects `slots`, `locale`, `remote`, and `remote.agentMemoryManager`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The host half registers nothing. The client half registers one `settings.section` entry with id `agent-memory` and order 16, which places it between Plugins (15) and Agent Presets (20) in the navigation.

`MemorySection` receives its four Remote calls as injected callbacks — `listWorkspaces`, `listEntries`, `remember`, and `forget` — so the component never reads `ctx` directly. Each callback unwraps the `RemoteResult` and throws with the error code and message, and the component renders that reason in a `role="alert"` note. The component owns the selected workspace, the loaded entries, and the add or edit form state, and reloads on Refresh or Retry.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Settings shell](../ui-settings-general/README.md) — the panel this section registers into.
- [agent-memory](../../memory/agent-memory/README.md) — the durable store and the model-facing tools.
- [agent-memory-manager](../../host/agent-memory-manager/README.md) — the Remote behind every call here.

## Model Experience

None, as the package is a browser-side UI plugin layer that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- The section manages memory only for workspaces the Host registry knows about, and it has no pagination: every entry of the selected workspace is loaded at once.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No companion is published because the section holds no invariant of its own: every read and write crosses `agentMemoryManager`, and its specs assert the rendered states against injected callbacks.

</details>
