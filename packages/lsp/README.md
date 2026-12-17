---
description: "The lsp group map: language-server code navigation and analysis through the LSP seam, its stdio provider, and the model-facing lsp tool, for users and maintainers navigating the group."
kind: "package-group"
---

# lsp/ — Language-server code navigation

English | [中文](README.zh.md)

## Summary

The lsp group lets agents work with code through language servers: go to definitions, find references and implementations, read hover documentation, check a file's current diagnostics, and read its symbol outline. Use `lsp-stdio` to connect local stdio language-server commands and extension mappings, and `tool-lsp` to make those operations available to the model. `lsp-defaults` mounts the servers an installation can run without configuration: a packaged TypeScript server plus optional PATH-detected ones, each omitted when it cannot start. The shared `lsp` package keeps provider choice and normalized results consistent, so changing servers does not change model requests.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`lsp/`](lsp/README.md) | Defines the code-navigation service: provider selection by file extension, eight normalized operations over a cursor, a document, or the workspace, and structured errors | `ctx.lsp` |
| [`lsp-stdio/`](lsp-stdio/README.md) | Drives configured stdio language-server commands as providers over `ctx.fs` and `ctx.subprocess` | registers on `ctx.lsp` |
| [`lsp-defaults/`](lsp-defaults/README.md) | Mounts the packaged TypeScript server and optional PATH-detected servers, omitting each one that cannot start | registers on `ctx.lsp` |
| [`tool-lsp/`](tool-lsp/README.md) | Exposes precise code navigation, diagnostics, and outlines to the model through the `lsp` tool | registers on `ctx.tools` |

Providers register capabilities, not tools: `tool-lsp` is the only owner of the model-facing name, schema, prompt guidance, and presentation, so swapping a provider never changes how the model asks for navigation.

An operation belongs to one of two families, and the request says which. `goToDefinition`, `findReferences`, `goToImplementation`, and `hover` answer about a cursor and carry a position; `getDiagnostics` and `getFileOutline` answer about a whole document and carry none. `rename` takes a cursor and a new name and returns edits without writing them, and `findWorkspaceSymbols` takes a query and searches the whole project. A provider rejects a cursor operation that arrives without one rather than inventing a position, because a fabricated cursor would answer about the wrong node.

-----

<a id="related-documentation"></a>
## Related documentation

- [LSP navigation subsystem](../../docs/subsystems/lsp.md) — operations, coordinates, requests and results, and `LspError` codes.
- [Generated tool catalog](../../docs/tool-catalog.md#eddym06traceagent-tool-lsp) — the `lsp` schema the model receives.

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
