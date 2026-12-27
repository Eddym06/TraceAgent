---
description: "Browser approval UI that answers Host permission requests through the scoped interaction path."
kind: "package-reference"
---
# @eddym06/traceagent-client-ui-approval

English | [中文](README.zh.md)

## Summary

Browser approval presentation over the Agent-scoped Remote Event waterfall. The plugin publishes each pending request through `ctx.uiSession`, aggregates simultaneous pending requests across a session and its descendant subagents in `ApprovalQueueStore` for the composer `DecisionTray`, displays the command and origin of a subagent's request, optional `riskLevel`, `reversible` checkpoint seals, `summary`, and `recommendation`, supports batch `Allow recommended` / `Reject all` decisions alongside per-item actions, renders inline Chat notices for denied outcomes or `autoApprovedBy` decisions, and optionally renders correlated Tool detail. Use it when a browser must collect approval for waiting Host operations.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package presents approval requests in the browser and registers nothing model-facing.

#### KV Cache effect

None; approval request and response rendering does not alter a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The panel exposes transient decisions only** — it supports allow-once and reject; persistent permission policy remains owned by Host-side approval packages.


<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. Registries own and observe the Remote listener and temporary Slot entry.
