---
description: "Web card for the show_widget tool: an interactive drawing in the chat, run in nested sandboxed frames with no network."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-widget

## Summary

Shows each recorded `show_widget` call as a drawing in the chat, named by its title. The drawing follows the app's colours, sizes itself up to 1200 pixels, and can put text in the message box through `sendPrompt`.

## Table of Contents

- [Isolation](#isolation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="isolation"></a>
## Isolation

The drawing runs in a frame with `sandbox="allow-scripts"`, so it has no origin and cannot read the app, its storage, or files. That frame sits inside a second one whose policy forbids network requests and frame navigation; without the outer frame a script could send data by navigating its own frame. `sendPrompt` is honoured only while the drawing has the focus, is cut to 2000 characters, and only fills the message box: the person sends it.

**Runtime invariant:** No companion is published: the card derives from the log and keeps only its frame height.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-show-widget](../../interaction/tool-show-widget/README.md), which owns the model-visible schema and result.

#### KV Cache effect

No direct effect; a text a drawing puts in the message box reaches the model only as the message the person sends.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **A theme change restarts the drawing** — its state is lost when the app switches between light and dark.
- **WebRTC is outside the policy** — Content-Security-Policy does not restrict peer connections.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
