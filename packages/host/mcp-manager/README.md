---
description: "Remote service that lists, adds, removes, and describes the MCP servers of one installation's profile patch file, and tells the model which server to use by its written description, for the MCP settings tab and for maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-host-mcp-manager

English | [中文](README.zh.md)

## Summary

The `mcpManager` Remote lets the web client manage the MCP servers of the installation it runs in. Each server is one `@eddym06/traceagent-mcp-client` row in the profile's `cordis.patch.yml`; this package lists rows with live tool counts, adds, removes, and describes them, and the profile's live reload connects or disconnects the server. Each installation resolves its own file from its own home, so an npm-installed `ta` and a repository checkout never share servers. A row's description also guides the model's choice between servers.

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

Mount `@eddym06/traceagent-host-mcp-manager` in a profile that serves the web client; the `web-app` bundle already does. Clients call five Remote methods under the `mcpManager` namespace:

| Method | Effect |
|---|---|
| `listServers` | Returns the patch file path and every MCP row with its transport, launch line, environment variable names, description, the number of tools it currently has registered, the EnvyLock names it uses, and why its last connection failed. |
| `checkLaunchers` | Says whether this computer has `npx` and `uvx`, which start most servers. |
| `addServer` | Validates and appends a `stdio` or `streamable-http` row. A duplicate server name or an invalid field is refused with a reason and the file is left untouched. It takes `env`, `headers`, and private values; see [Private values](#private-values). |
| `removeServer` | Deletes one MCP row, including the comment block directly above it, and the private values stored with it. |
| `describeServer` | Stores the given description on a row, or, when none is given, asks the default model to write one from the server's registered tools. |

A failed call returns `ok: false` with an `error` string instead of throwing, so a caller can show the reason inline.

### Which file it edits

By default the service edits `profiles/web/cordis.patch.yml` under the installation's home (`$TA_HOME`, or `~/.ta`). Set the `patchPath` config to point at another patch file. Comments, `!!js` expressions, and every non-MCP row in the file are preserved byte for byte, and a file whose only content is `[]` is rewritten as a valid list on the first add and restored to `[]` when the last row is removed.

<a id="private-values"></a>
### Private values

A request lists each private value in `secrets` and refers to it as `{{KEY}}` inside `env` or `headers`. The service stores the value in the [EnvyLock](../../credentials/envylock/README.md) vault as `MCP_<SERVER>_<KEY>` and writes only `[EnvyLock:MCP_<SERVER>_<KEY>]` in the file. Without a vault the request is refused. `signIn` gives the user five minutes to sign in on a web page during the first connection.

### Descriptions

A description is one line of guidance telling the model when a server is worth using. When a server is added without one, a background pass waits up to about 28 seconds for the server to register its tools, then asks the default model to write a description from the tool names and summaries and stores it. Failures of that pass are logged, not shown; the description can be requested again with `describeServer`.

### Servers of another plugin

A plugin that connects a server itself calls `ctx.mcpManager.provide({ serverName, description, start, instructions })`. The model finds that server in the guide and in `mcp_list` and activates it with `mcp_use` like the others. `start` runs before the activation and can open the program behind the server; `instructions` is added to the result. The server is not in the patch file, `listServers` leaves it out, and its name cannot be added again. The returned function withdraws it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The patch file is user-owned text, so rows are located and spliced by line instead of parsed and re-serialized: a row is a `- id:` whose next content line is the mcp-client `name:`, and it ends at the next row or `- insert:` at the same or lower indent. Trailing blank and comment lines belong to the next row. Every write is a read-modify-write under `withFileLock` and replaces the file atomically, so concurrent editors and the live reload never see a half-written file.

The model-facing guide is derived state: it is recomputed from the file after every edit and on `tools/change`, and the prompt section reads the latest value at assembly time.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `McpManagerGateway`: the `mcpManager` Remote, the guide section, and the background description pass |
| [`src/patch-file.ts`](src/patch-file.ts) | Pure row reader, renderer, and editors for the patch file text |
| [`src/lazy.ts`](src/lazy.ts) | The per-session gate: `mcp_list`, `mcp_use`, and `mcp_release` |
| [`src/types.ts`](src/types.ts) | Public payload types |
| — | No runtime invariant companion is published; the file is the only state and every call re-reads it. |

Typert generates the Host and Client Remote artifacts exposed by `./typert` and `./remote`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [MCP client plugin](../../mcp/mcp-client/README.md) — the plugin each managed row mounts, and the `mcp__<server>__<tool>` naming.
- [Remote assembly](../../api/remotes/README.md) — how clients consume `mcpManager` without importing the Host implementation.
- [MCP settings tab](../../client/ui-settings-mcp/README.md) — the browser surface that calls this service.

-----

<a id="model-experience"></a>
## Model Experience

### The MCP server guide section

#### What the model sees

When at least one MCP row or provided server carries a description, the system prompt gains a `mcp-server-guide` section at order `900000000`, after the persona and tool sections. It lists each described server under its tool prefix; rows without a description are omitted. With no described row the section is empty and contributes nothing.

##### Verbatim guide text

```markdown
MCP servers are connected. Their tools are named mcp__<server>__<tool>. Choose the server by these notes before calling its tools:
- mcp__<serverName>__*: <description>
```

#### Token effect

Conditional and proportional: one fixed sentence plus one line per described server on every request of every agent, and none while no server is described. Descriptions are capped at 1400 characters each.

#### KV Cache effect

The section sits late in the system prompt, so an edit to a description changes only the tail of the prompt prefix; the rest of the prefix is unchanged. Adding, removing, or describing a server invalidates cached prefix from that point for every agent.

### The description request

#### What the model sees

When a description is generated, the default model receives one auxiliary request: a short system instruction, the server name, and up to 60 tool names with summaries of at most 240 characters, capped at about 6000 characters in total, asking for two or three sentences on when to use the server and when not to. The request is separate from any session and leaves no session history.

#### Token effect

One auxiliary call per generated description, bounded by the tool digest and a 340-token output cap.

#### KV Cache effect

Independent of every session's cache: the request has no session prefix to reuse or disturb.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only the profile's patch file** — servers scoped to one agent preset, or declared in another layer such as a bundle or `--patch` overlay, are neither listed nor editable.
- **No edit of an existing row's launch fields** — changing a command, arguments, or URL means removing the row and adding it again; only the description can be rewritten in place.
- **Description on read only** — a description written by hand into the file is picked up on the next edit or tool change, not the instant the file is saved.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The method names carry the `Server` suffix on purpose: the generated client namespace service reserves plain `add` and `remove`, and a Remote with a reserved name fails `api-remotes` at load.

</details>
