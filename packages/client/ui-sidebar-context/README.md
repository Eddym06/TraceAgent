---
description: "The Context row of the Overview rail: how full the model's context is, how it splits into system prompt, tool definitions and messages, and the tokens the MCP servers' tool definitions cost, for users and maintainers of the web client."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-sidebar-context

## Summary

Use `ui-sidebar-context` to see what fills the model's context. It adds a Context row to the Overview rail. The row shows the occupancy percent and opens downward, like Background Tasks, onto the occupancy ring with its used and available tokens, the split into system prompt, tool definitions and messages, and the tokens each MCP server's tool definitions cost. It opens no tab and no window. The ring used to sit beside the composer's send button.

## Table of Contents

- [What it registers](#what-it-registers)
- [The row](#the-row)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

The client plugin injects `slots`, `locale`, `remote`, and `remote.mcpManager`. It registers English and Spanish dictionaries and one row under `sidebar.right.overview.more`, the seat the [Overview rail](../ui-sidebar-right/README.md) draws its secondary rows from. The host half is empty.

<a id="the-row"></a>
## The row

The row reads the session's `contextPressure` and `contextBreakdown` projections from `token-meter`. The ring and bar stay empty, with a note, until a provider reports both a token figure and a route capacity. The bar's total length is the provider-exact percentage; the three colored parts only proportion it by the heuristic breakdown, and a part with no tokens is not drawn. The figure prefers the projected tokens, so a compaction shows at once.

The MCP block calls `mcpManager.listServers` each time the row opens. Each server's `toolTokens` is an estimate of what its registered tool definitions cost every request (characters divided by four, the density the token meter uses); the block shows the total and one line per server. These tokens are part of the Tool definitions line above, not an addition to it.

## Model Experience

None, as the package is a browser-side UI plugin layer that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- The MCP figure is a heuristic of the definitions' size, not a provider count, and does not include the tokens of MCP tool calls and results, which count as messages.
- The Browser tab no longer has an Overview row. It opens from the guide page and from the first `browser_*` tool call of a session.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No companion is published because the row owns no independent runtime observation: it reads session projections and the `mcpManager` Remote, and its specs assert the rendered occupancy, breakdown, and per-server totals.

</details>
