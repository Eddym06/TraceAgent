# Agent Note: Agent3D on the Extensions page

Status: implemented

## Problem

The Extensions page was empty. Agent3D, a 3D workbench with its own MCP server, could be used from TraceAgent only by someone who ran it from source and added its server by hand. The model then saw 55 tools, could answer the program's own requests for agreement, and the user had to look for the screen in another window.

## Decision

- **Agent3D stays a separate program.** The [extension manager](../../../../packages/host/extension-manager/README.md) downloads its installer, runs it, and talks to it over MCP and HTTP. Agent3D is AGPL-3.0 and TraceAgent is MIT, so none of its code is included; the page carries only its mark and one picture, which belong to the same author.
- **The installer is trusted by its release.** The file must come from the download address of the Agent3D repository and match the SHA-256 that GitHub lists for it. A new version then needs no change here. A file without a listed checksum is refused.
- **The user answers requests for agreement.** The [MCP client](../../../../packages/mcp/mcp-client/README.md#the-users-agreement) hides the argument with which the program takes the agreement and asks the user. It is a question and not an approval, because the default permission mode rejects or grants approvals without showing them.
- **The workbench is a right Sidebar tab with the program's own page in a frame.** It opens beside the chat, at the first call of a session or from **Open**.
- **Actions run in the Host and the page asks for their progress.** An installation survives a closed page, and no new event crosses the connection.
- **Its tools wait for `mcp_use`,** like those of every other server, because their definitions take about 43,000 tokens. mcp-manager gained `provide` for a server that another plugin connects, and the call opens the program when it is closed.
- **The page says when nothing is published.** Agent3D has no release yet. `TA_AGENT3D_INSTALLER` points at a local installer to try the whole path before there is one.

## Alternatives considered

- **Including Agent3D in TraceAgent.** It is a Python program of about 770 MB installed, with another license.
- **A checksum written in this repository.** It would also protect against a changed release, and every version of Agent3D would need a release of TraceAgent.
- **A row in the profile's patch file.** The row would stay when the program is closed or removed, and the address can change when its port is taken.
- **Drawing the 3D scene in TraceAgent.** It would be a second client of Agent3D to maintain.

## Consequences

The facts about the installer are written twice, here and in the Agent3D repository. A change of its arguments, mark file, or registry key has to reach both. Restrictions of the session gate are now replaced before the old one is lifted; the earlier order left a second one in place when a server registered its tools late, and its tools stayed hidden after `mcp_use`.
