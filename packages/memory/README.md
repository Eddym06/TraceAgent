---
description: "The memory package group: a durable, model-writable notebook scoped by workspace that later sessions see again automatically."
kind: "package-group"
---

# memory/ — agent memory

## Summary

The memory group lets the model keep small notes of its own across sessions, scoped to the workspace it runs in. A note saved in one session is shown again at the start of every later session in that workspace, and the model can list and forget what it saved. The group has one package; this page maps it, and the package README owns the details.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

<a id="packages"></a>
## Packages

| Package | Role |
|---|---|
| [`agent-memory`](agent-memory/README.md) | Provides memory_remember, memory_list and memory_forget, and injects the saved notes at the start of each session |

<a id="related-documentation"></a>
## Related documentation

- [Storage subsystem](../../docs/subsystems/storage.md) — the durable KV records the notes persist as.

<a id="dev-note"></a>
## Dev Note

None.
