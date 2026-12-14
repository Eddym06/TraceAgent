---
description: "The model-facing show_widget tool: an interactive HTML or SVG drawing shown inside the chat, run by the client in an isolated frame."
kind: "package-reference"
---

# @eddym06/traceagent-tool-show-widget

## Summary

`show_widget` lets the model answer with a drawing: a mockup, a diagram, a chart, or a small calculator. The call records a title and the code and returns at once; the Host never runs the code, and a client presents the recorded call.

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

Compose this plugin wherever the model should be able to draw: it registers one tool on `ctx.tools`.

| Field | Default | Meaning |
|---|---:|---|
| `maxCodeBytes` | 200000 | Largest accepted drawing in UTF-8 bytes; a larger call fails with the size and the limit |

A title of at most 80 characters and non-empty code are required.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Tool registration, limits, and the immediate result |
| — | No runtime invariant companion is published: a recorded drawing commits nothing beyond its own `tool/call` and `tool/result` pair. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-widget](../../client/ui-widget/README.md) — the Web card that runs the drawing.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The generated [`show_widget` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-show-widget), whose description states the frame's limits, the theme variables, and `sendPrompt`.

#### Token effect

Fixed schema cost on every request where the tool is visible.

#### KV Cache effect

Prefix-stable while the definition and visibility are unchanged.

### Tool-call history and result

#### What the model sees

Its own call arguments, including the code, and the result `{"shown":true}`.

#### Token effect

The code is retained in history like any tool argument; compaction removes it with the rest.

#### KV Cache effect

Append-only.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The model never sees the rendering** — a drawing that fails in the browser still returns `shown`.
- **Other clients show the call only** — the TUI and headless profiles have no frame to run it in.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
