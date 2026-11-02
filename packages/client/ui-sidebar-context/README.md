---
description: "The Context tab of the right Sidebar: how full the model's context is, how it splits into system prompt, tool definitions and messages, and the MCP servers whose tools the agent can call, for users and maintainers of the web client."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-sidebar-context

## Summary

Use `ui-sidebar-context` to see what fills the model's context. It registers the `context` tab type in the right Sidebar and a Context row in the header's Overview menu. The tab shows the context occupancy ring with its used and available tokens, the split into system prompt, tool definitions and messages, and the MCP servers with their live tool counts. The ring used to sit beside the composer's send button.

## Table of Contents

- [What it registers](#what-it-registers)
- [The tab](#the-tab)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="what-it-registers"></a>
## What it registers

The client plugin injects `slots`, `locale`, `remote`, `remote.mcpManager`, `sidebarRight`, and `sidebarRightTabs`. It registers the `context` tab type with a guide entry, the tab body, the chip title, English and Spanish dictionaries, and one Overview row under `sidebar.right.overview.more`. The host half is empty.

<a id="the-tab"></a>
## The tab

The body reads the session's `contextPressure` and `contextBreakdown` projections from `token-meter`. The ring and bar stay empty, with a note, until a provider reports both a token figure and a route capacity. The bar's total length is the provider-exact percentage; the three colored parts only proportion it by the heuristic breakdown, and a part with no tokens is not drawn. The figure prefers the projected tokens, so a compaction shows at once.

The MCP block calls `mcpManager.listServers` once when the tab opens and lists each server with its connected state and `mcp__<server>__*` tool count. A failed read shows a short notice and nothing else.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The MCP block lists servers and counts, not each tool's name or description.
- The Browser tab no longer has an Overview row. It opens from the guide page and from the first `browser_*` tool call of a session.
