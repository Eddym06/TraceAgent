---
description: "The Plugins page of the traceagent web client, a catalog of services that connect in a few steps, and the empty Extensions page, for users and Web client maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-marketplace

## Summary

Two rows under New session open two pages. **Plugins** lists services and programs the agent can use, such as GitHub, Notion, or a database, by category and with a search. Choosing one opens a window that says what it does, gives a request to try, lists the steps to connect it, and says where the user's data goes. **Extensions** has no content yet. Each connector is an MCP server that the page adds to the installation through the `mcpManager` Remote; a key goes to the EnvyLock vault and never to the settings file.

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

The `web-app` bundle mounts it. It needs the `mcpManager` Remote of [mcp-manager](../../host/mcp-manager/README.md) and the Settings navigation.

### How a connector connects

| The card says | What the user does | What is added |
|---|---|---|
| No account | Presses Connect | The service's address, or a program that `npx` or `uvx` downloads and runs |
| Your account | Presses Connect and signs in on the service's page, which opens in the browser | `npx mcp-remote <address>`, which keeps the permission in `~/.mcp-auth` |
| Needs a key | Creates a key on the linked page and pastes it | The address or program, with the key's EnvyLock name in a header or variable |
| Needs details | Types an address or connection string | The program, with those values in variables |

While a window is open it follows the connection: starting, connected with its number of tools, or not connected with the reason the server gave. Disconnecting takes two presses and deletes the key. When Node.js or uv is missing, the window says so before the user tries.

### Yours

Connected services appear first, together with MCP servers added by hand. Those, and **Add your own**, open Settings → Plugins → MCP.

### Adding a connector

Add an entry to [`catalog.ts`](src/client/catalog.ts), with `about.<id>` and `ask.<id>` in both files of [`locales/`](src/client/locales/), and optionally a `note.<id>` and a logo. Check the address or package name against the live service or its registry first. A sign-in address must accept client registration, or `mcp-remote` cannot start the sign-in.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The catalog is data and [`connect.ts`](src/client/connect.ts) holds the rules between an entry, the typed values, and the request to the Host, without React or Remote calls. The connector id is the MCP server name, so a configured row is recognized without a second record of what was connected. State is always read from the Host, every four seconds while the page is open.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Plugin entry: dictionaries, both pages, their sidebar rows, and the Remote callbacks |
| [`src/client/PluginsPanel.tsx`](src/client/PluginsPanel.tsx) | The catalog page |
| [`src/client/ConnectorIsland.tsx`](src/client/ConnectorIsland.tsx) | The information window of one connector |
| [`src/client/ExtensionsPanel.tsx`](src/client/ExtensionsPanel.tsx) | The empty Extensions page |
| [`src/client/catalog.ts`](src/client/catalog.ts), [`src/client/logos.ts`](src/client/logos.ts) | The connectors and their logos |
| [`src/client/connect.ts`](src/client/connect.ts) | Pure connection rules |
| — | No runtime invariant companion is published; the pages hold no state beyond the Host's answer. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [MCP manager service](../../host/mcp-manager/README.md) — the Remote the page calls and the file it edits.
- [MCP client plugin](../../mcp/mcp-client/README.md) — the plugin each connected service mounts.
- [EnvyLock](../../credentials/envylock/README.md) — the vault that holds the keys.
- [Decision note](../../../.agents/notes/implemented/feature/2026-12-28-plugins-page.md) — why connectors are MCP servers and how sign-in works.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package registers nothing model-facing itself; the [MCP manager](../../host/mcp-manager/README.md#model-experience) owns the line that describes each connected service to the model.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Not every connector was tried with a real account.** Addresses were checked to answer and packages to exist, on 2026-12-28; a maker can change either.
- **The sign-in page opens on the computer that runs TraceAgent,** so a phone that uses it remotely cannot finish a sign-in.
- **A program is downloaded at its newest version** and runs with the user's permissions, outside the agent's sandbox.
- **A key cannot be replaced in place;** disconnect and connect again.
- **The Extensions page is empty** until its content is decided.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The page imports icons from `ui-primitives`, which the web shell serves from its own build, so a new icon needs `pnpm run build:web` before the page can load.

</details>
