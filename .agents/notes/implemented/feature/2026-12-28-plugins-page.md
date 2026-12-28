# Agent Note: The Plugins page

Status: implemented

## Problem

An MCP server could be added only from Settings, by someone who knew its command, its variables, and where to put a key. The form could not take a key at all, so keys ended in the profile file as plain text.

## Decision

- **Connectors are MCP servers.** The [Plugins page](../../../../packages/client/ui-marketplace/README.md) is a catalog of prepared rows for the existing [`mcpManager`](../../../../packages/host/mcp-manager/README.md) Remote, so sessions, permissions, and on-demand activation work as they did.
- **Keys go to EnvyLock.** The request carries private values apart from `env` and `headers`, which only refer to them. The Host stores them as shared values and writes `[EnvyLock:NAME]` in the file; the [MCP client](../../../../packages/mcp/mcp-client/README.md) fills the names in at each connection. The vault then also masks them in tool results. Removing a server deletes the values stored with it and no others.
- **Sign-in goes through `mcp-remote`.** It implements the MCP authorization flow and keeps its own tokens. Its first connection waits five minutes for the user, and it is retried at most twice, because each attempt can open another page.
- **The connection reports its result** in the `mcp/connection` event, so the page can show why a key was refused.
- **Only connectors that were checked are listed.** A sign-in service is listed when its authorization server accepts client registration. Asana, Box, and Slack's own server do not, so the first two are absent and Slack uses a token.

## Alternatives considered

- **OAuth inside the MCP client.** It would remove the need for Node.js and keep the tokens in the vault. It is the better end state; it was left out because it needs a callback route, token storage, and a way to ask for consent again.
- **A catalog downloaded from a registry.** It would hold more entries, but entries that nobody checked start programs on the user's computer.
- **A key in the profile file.** Rejected: that file is copied, shared, and shown.

## Consequences

The catalog ages: addresses and package names have to be checked again from time to time. `McpServerRow` has the new fields `secretNames` and `problem`.
