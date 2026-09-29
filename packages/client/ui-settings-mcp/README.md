---
description: "MCP tab in Web Plugins settings for the traceagent web client: lists this installation's MCP servers with live connection state, and adds, removes, and describes them without editing a file."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-settings-mcp

English | [中文](README.zh.md)

## Summary

The **MCP** tab in Settings → Plugins manages the MCP servers of the installation the page is served from. It shows each server with its transport, launch line, whether it is connected, and its description, and lets the user add a server, edit or generate its description, and remove it. The tab reads and writes through the `mcpManager` Remote; every change lands in the installation's own profile file and the profile's live reload applies it, so an npm-installed `dsh` and a repository checkout each show and edit only their own servers.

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

Open Settings, choose **Plugins**, and select the **MCP** tab. The tab reads no Remote during plugin activation: opening it mounts the component, which lists the servers and then refreshes every five seconds so a server that has just connected shows its tool count.

### The `/mcp` command

The composer's **+** menu lists an **MCP** row in its Commands section, and typing `/mcp` runs the same command. It submits nothing: it opens Settings directly on this tab.

### Reading a card

Each card names the server, its transport (local process or HTTP), and a green **Tools: N** tag when the server has registered tools, or **Not connected** otherwise. Below are the launch line — command and arguments, or the URL — and the names of any environment variables the row sets; their values are never shown.

### Adding a server

**Add server** opens a form. The server name becomes the prefix of its tools (`mcp__name__…`) and accepts letters, digits, underscore, and hyphen. A local process needs a command and optional arguments, one per line; an HTTP server needs a URL. The description is optional: left empty, the model writes one once the server has connected. A refused request shows its reason inside the form and keeps what was typed.

### Descriptions and removal

The description box on a card is what the model reads to choose between servers. **Save description** stores the edited text; **Write with model** replaces it with one the model writes from the server's tools. **Remove** asks for a second press before it deletes the server's row.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The plugin registers one entry in the `settings.plugins.tab` slot with id `mcp` and injects four plain callbacks — list, add, remove, describe — that each call the `mcpManager` Remote and turn a failed result into a thrown error. The component owns only view state; the server list is always re-read from the Host after a change rather than patched locally, so the tab shows the file's truth.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Plugin entry: dictionaries, slot registration, the `/mcp` command, and the four Remote callbacks |
| [`src/client/McpSettingsTab.tsx`](src/client/McpSettingsTab.tsx) | The tab: server cards, add form, states |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese dictionaries |
| [`src/index.ts`](src/index.ts) | Inert Host loader entry |
| — | No runtime invariant companion is published; the tab holds no state beyond the Host's answer. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [MCP manager service](../../host/mcp-manager/README.md) — the Remote this tab calls and the file it edits.
- [MCP client plugin](../../mcp/mcp-client/README.md) — the plugin each listed row mounts.
- [Plugin inventory settings surface](../ui-settings-plugin-inventory/README.md) — the sibling tab in the same Plugins section.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Description and add/remove only** — an existing server's command, arguments, or URL cannot be edited in place; remove the server and add it again.
- **Profile-scoped servers only** — servers declared outside the installation's profile patch file, such as in a bundle or a per-agent composition, are not listed.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
