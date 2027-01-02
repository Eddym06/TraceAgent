---
description: "The Plugins page of the traceagent web client, a catalog of services that connect in a few steps, and the Extensions page, which installs Agent3D and shows its workbench beside the chat, for users and Web client maintainers."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-marketplace

## Summary

Two rows under New session open two pages. **Plugins** lists services the agent can use, such as GitHub, Notion, or a database. Choosing one says what it does, how to connect it, and where the user's data goes. Each is an MCP server that the page adds to the installation; a key goes to the EnvyLock vault and never to the settings file. **Extensions** holds programs with their own screen that the agent works with. The first is Agent3D: the page installs, opens, and removes it, its workbench opens beside the chat, and its calls appear in plain words.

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

The `web-app` bundle mounts it. It needs the `mcpManager` Remote of [mcp-manager](../../host/mcp-manager/README.md), the `extensionManager` Remote of [extension-manager](../../host/extension-manager/README.md), the Settings navigation, and the right Sidebar.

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

### Agent3D

| State | Buttons |
|---|---|
| Not installed | **Install**, **More information** |
| Downloading | The same, and **Cancel** |
| Installed | **Open**, **More information**, **Uninstall** |
| Open, but not installed from here | **Open**, **More information**, and **Disconnect** once the agent may use it |

**Install** cannot be pressed while nothing is published or when the system has no installer, and the page says why. **Uninstall** takes two presses, and the first says that the projects stay. **Open** starts the program, goes to the conversation, and shows the workbench tab.

The tab shows the program's own screen with the name of the open project and **Open in a window**. It also opens by itself at the first Agent3D call of a session. The guide of the right Sidebar does not offer it, because everyone sees that guide and most people do not have the program. On another device than the one that runs TraceAgent it says so, because the program answers only on its own computer. The camera is not given to the embedded screen; for hand control, open it in a window.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The catalog is data and [`connect.ts`](src/client/connect.ts) holds the rules between an entry, the typed values, and the request to the Host, without React or Remote calls. The connector id is the MCP server name, so a configured row is recognized without a second record of what was connected. State is always read from the Host, every four seconds while the page is open.

The extension side has one shared source, [`extensions/source.ts`](src/client/extensions/source.ts). It asks the Host only while the page or the tab is on screen, and more often during an action. One view registered under `mcp__agent3d` serves every tool of the server.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Plugin entry: dictionaries, both pages, their sidebar rows, and the Remote callbacks |
| [`src/client/PluginsPanel.tsx`](src/client/PluginsPanel.tsx) | The catalog page |
| [`src/client/ConnectorIsland.tsx`](src/client/ConnectorIsland.tsx) | The information window of one connector |
| [`src/client/extensions/register.ts`](src/client/extensions/register.ts) | The page, the workbench tab, the tool rows, and the Remote callbacks of the extensions |
| [`src/client/extensions/ExtensionsPanel.tsx`](src/client/extensions/ExtensionsPanel.tsx), [`ExtensionInfo.tsx`](src/client/extensions/ExtensionInfo.tsx) | The Extensions page and its information window |
| [`src/client/extensions/Workbench.tsx`](src/client/extensions/Workbench.tsx) | The tab with the program's screen |
| [`src/client/extensions/Agent3DRow.tsx`](src/client/extensions/Agent3DRow.tsx) | One call in the conversation |
| [`src/client/catalog.ts`](src/client/catalog.ts), [`src/client/logos.ts`](src/client/logos.ts) | The connectors and their logos |
| [`src/client/connect.ts`](src/client/connect.ts) | Pure connection rules |
| — | No runtime invariant companion is published; the pages hold no state beyond the Host's answer. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [MCP manager service](../../host/mcp-manager/README.md) — the Remote the page calls and the file it edits.
- [Extension manager service](../../host/extension-manager/README.md) — what Install, Open, and Uninstall do to the computer.
- [MCP client plugin](../../mcp/mcp-client/README.md) — the plugin each connected service mounts.
- [EnvyLock](../../credentials/envylock/README.md) — the vault that holds the keys.
- [Decision note](../../../.agents/notes/implemented/feature/2026-12-28-plugins-page.md) — why connectors are MCP servers and how sign-in works.
- [Agent3D decision note](../../../.agents/notes/implemented/feature/2027-01-02-agent3d-extension.md) — why Agent3D is a separate program beside the chat.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package registers nothing model-facing itself; the [MCP manager](../../host/mcp-manager/README.md#model-experience) owns the line that describes each connected service to the model, and the [extension manager](../../host/extension-manager/README.md#model-experience) what it reads about Agent3D.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Not every connector was tried with a real account.** Addresses were checked to answer and packages to exist, on 2026-12-28; a maker can change either.
- **The sign-in page opens on the computer that runs TraceAgent,** so a phone that uses it remotely cannot finish a sign-in.
- **A program is downloaded at its newest version** and runs with the user's permissions, outside the agent's sandbox.
- **A key cannot be replaced in place;** disconnect and connect again.
- **The workbench keeps its own language and colors;** it does not follow those of TraceAgent.
- **The page carries the picture of Agent3D inside its script,** about 88 kB, because Client bundles ship no separate files.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The page imports icons from `ui-primitives`, which the web shell serves from its own build, so a new icon needs `pnpm run build:web` before the page can load.

</details>
