---
description: "Remote service that installs, opens, connects, and removes Agent3D from the Extensions page, for users who want to know what it does to their computer and for maintainers of extensions."
kind: "package-reference"
---

# @eddym06/traceagent-host-extension-manager

## Summary

The `extensionManager` Remote looks after the programs of the [Extensions page](../../client/ui-marketplace/README.md): programs with their own screen that the agent works with. There is one, [Agent3D](https://github.com/Eddym06/Agent3D). The service downloads its published installer, checks it, runs it, opens the program, gives the agent its tools over MCP, and removes it. Each extension stays a separate program with its own license; no code of it is part of TraceAgent.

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

The `web-app` bundle mounts it. It needs [mcp-manager](../mcp-manager/README.md) and the tool registry, and uses the skill registry when there is one.

| Method | Effect |
|---|---|
| `listExtensions` | Describes each extension: installed or not, open or not, its version, the project open in it, the installer that could be used, the work in progress, and why the last action did not finish |
| `installExtension` | Downloads the latest published installer, checks it, runs it for the current user, and connects the program |
| `openExtension` | Opens the program when it is closed and waits until the agent has its tools |
| `uninstallExtension` | Runs the program's own uninstaller; the projects are outside its folder and stay |
| `disconnectExtension` | Takes the tools away from the agent and leaves the program as it is |
| `cancelExtension` | Stops a download; an installer that already runs is left to finish |

Installing, opening, and uninstalling answer at once and go on in the background. One action runs at a time. Nothing is downloaded, installed, or removed without one of these calls.

### What it does to the computer

- The installer comes from the latest release of the Agent3D repository on GitHub. It must be an `Agent3D-Instalar-<version>.exe` under that repository's download address, with the SHA-256 that GitHub lists for it. A file with another size or checksum is deleted without running it.
- It runs with `/silencioso`, for the current user, without administrator permission. The program goes to `%LOCALAPPDATA%\Programs\Agent3D`.
- The choice to let the agent use it is kept in `extensions.json` under the installation's home. After a restart the service connects the program again by itself when it is open.
- Uninstalling stops with a warning while the open project has unsaved changes.

### A copy that was not installed from here

An Agent3D that answers on its port is used whether or not it was installed from the page. Run it from its source code, and the page shows it as open and can connect it.

### Try an installer before it is published

Set `TA_AGENT3D_INSTALLER` to the path of an installer on this computer before starting TraceAgent. Install then runs that file in place of the published one.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The service looks at the computer and makes the rest match: whether the installer's mark file exists, which port the program answers on, and what the user chose. From those facts it mounts or disposes one [mcp-client](../../mcp/mcp-client/README.md) and one [skill-filesystem](../../skill/skill-filesystem/README.md) below itself and offers the server to mcp-manager. The first look is at startup for an extension in use, and otherwise when a page asks. Looks run one after the other, every three seconds while the extension is connected. A program that accepts a connection and does not answer in time is treated as busy, not as closed.

### The user's agreement

Agent3D answers a delicate call with `confirmation_required` and expects it again with `confirmed: true`. The connection hides that argument from the model and puts the question to the user, in every permission mode. The [mcp-client page](../../mcp/mcp-client/README.md#the-users-agreement) describes the mechanism. The words of the two answers come from the page that connected the program and are stored with the choice.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ExtensionManagerGateway`: the Remote, the looks, and the actions |
| [`src/agent3d.ts`](src/agent3d.ts) | Facts about Agent3D: addresses, arguments, ports, and what the model reads about it |
| [`src/release.ts`](src/release.ts) | Finds, downloads, and checks the published installer |
| [`src/programs.ts`](src/programs.ts) | Runs the installer and opens the program, without this process's secrets |
| [`src/internals.ts`](src/internals.ts) | Test seams for the operating system and the publisher |
| [`src/types.ts`](src/types.ts) | Public payload types |
| — | No runtime invariant companion is published; what the page shows is read from the computer at each look. |

Typert generates the Host and Client Remote artifacts exposed by `./typert` and `./remote`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Extensions page](../../client/ui-marketplace/README.md) — the buttons that call this service, the workbench tab, and the tool rows.
- [mcp-manager](../mcp-manager/README.md) — how a session activates the server.
- [Decision note](../../../.agents/notes/implemented/feature/2027-01-02-agent3d-extension.md) — why Agent3D is a separate program and how its installer is trusted.

-----

<a id="model-experience"></a>
## Model Experience

### The Agent3D server

#### What the model sees

While the user lets the agent use Agent3D, the server guide and `mcp_list` of mcp-manager carry one more line that says when to use it. Its tools stay hidden until the model calls `mcp_use` with `agent3d`. That call opens the program when it is closed, and its result adds the program's own instructions and two sentences about working beside the user. When the program cannot be opened, the call fails with what the model should ask the user. With an installed copy, the skill catalog also lists the guide that Agent3D ships.

#### Token effect

One line of about 110 tokens in every request while it is connected. After activation in a session, the definitions of its tools, about 43,000 tokens with Agent3D 0.1.0, enter every later request of that session until `mcp_release`.

#### KV Cache effect

Connecting and disconnecting change the guide near the end of the system prompt. Activating it in a session adds the tool definitions and invalidates that session's cached prefix once.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Agent3D has no published installer yet.** Until its repository has a release with one, the page says so and Install cannot be pressed.
- **Installing works on Windows only,** the system its installer is for. Elsewhere a copy run from source can be connected.
- **The installer is not signed.** The checksum proves that it is the file GitHub serves for that release, and says nothing about who made it.
- **Updates are not offered.** A newer version is installed with its own installer.
- **The user's agreement covers the MCP tools.** A session that may run commands can still reach the program's HTTP address, as it can reach any program of the user.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The facts in `src/agent3d.ts` follow `scripts/instalador/Agent3D.cs` of the Agent3D repository. Check them when that installer changes its arguments, its mark file, or its registry key.

`this.ctx` inside a Remote call resolves services through the caller's context, so the plugins mounted below this one use the constructor's context.

</details>
