---
description: "The model-facing LSP tools: seven read-only language-server operations — cursor navigation, hover, per-file diagnostics, a document outline, and a project-wide symbol search — an impact walk that reports which symbols a change reaches, an atomic rename, and code actions applied atomically, with one-based UTF-16 coordinates and bounded results, for users and maintainers composing model code navigation."
kind: "package-reference"
---

# @eddym06/traceagent-tool-lsp

English | [中文](README.zh.md)

## Summary

`ta-tool-lsp` exposes four tools. `lsp` has seven read-only operations: definition, references, implementations, and hover about a cursor; `getDiagnostics` and `getFileOutline` about a file; `findWorkspaceSymbols` across the project. Positions are one-based UTF-16 and results are bounded. `impact` names the symbols a change reaches, nearest first. `lsp_rename` renames a symbol through the server and changes every file or none; `lsp_code_action` lists or applies the server's quick fixes and refactorings the same way. All need a session workspace root and a provider for the file's extension; the base composition mounts [ta-lsp-defaults](../lsp-defaults/README.md) for TypeScript. Choose them when text search is ambiguous.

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

An agent uses `lsp` when textual matches are ambiguous, before a change that needs precise definitions, implementations, or references, or to check its own work; the tool's prompt guidance tells it to prefer `search`/`read` for ordinary navigation.

### The tool

`lsp` takes `operation` and `file_path`, plus `line` and `character` for the four cursor operations and `query` for `findWorkspaceSymbols`. `line` and `character` are positive one-based UTF-16 cursor coordinates; an off-symbol position may return no results.

| Operation | Takes a cursor | Answers with |
|---|---|---|
| `goToDefinition`, `findReferences`, `goToImplementation` | yes | `path:line:character` locations, grouped by file |
| `hover` | yes | normalized hover text, or a no-hover notice |
| `getDiagnostics` | no | one line per problem: position, severity, message, and `[source(code)]` |
| `getFileOutline` | no | the symbol tree as an indented list of kind, name, position, and detail |
| `findWorkspaceSymbols` | no; takes `query` | one line per matching declaration: `path:line:character kind name`, with its container; `file_path` only picks the language server |

`findReferences` always includes the declaration, so impact analysis never misses the defining site. Provider choice, language id, workspace root, limits, timeout, and executable stay outside model input.

The two document operations exist because a text search cannot answer either question. `getDiagnostics` is the cheapest check that a change compiles and type-checks once a language server is configured, and `getFileOutline` reads a file's structure at a fraction of the tokens a full read costs.

`findWorkspaceSymbols` exists because the agent often knows a name but not the file. A text search returns every mention; the server returns declarations only, ranked by its own fuzzy match.

### The rename tool

`lsp_rename` takes `file_path`, `line`, and `character` on the symbol's name, plus `new_name`, and an optional `preview`. It asks the server for a rename edit (`textDocument/rename`), applies it to every file inside one `executionSafety` transaction, runs edit validation, and rolls everything back if any file fails. The answer names each file and how many edits it received; `preview: true` reports the same list without writing.

The tool exists because renaming by hand is the edit an agent gets wrong most often: a text search misses re-exports and shadowed names and catches strings and comments, while the server resolves the symbol itself. It registers only where `fs`, `executionSafety`, and `editValidation` exist, so a read-only deployment keeps the query tools alone. A file outside the workspace, a non-`file:` document, a file over `maxRenameFileBytes`, a rename spanning more than `maxRenameFiles` files, or a server edit that creates, renames, or deletes files fails before anything is written.

### The code action tool

`lsp_code_action` takes `file_path`, `line`, and `character`. Without `title` it lists the actions the server offers there, numbered, with their kind, whether the server prefers them, and why an action cannot be applied (disabled by the server, or command-only). With the exact `title` of one, it asks the server for that action again, resolving its edit when the server computes it lazily, and publishes the edit through the same transaction, version guard, validation, and limits (`maxRenameFiles`, `maxRenameFileBytes`) as `lsp_rename`; `preview: true` reports the files without writing. Server commands never run: an action that is only a command is refused, and one that carries an edit and a command applies the edit and says the command was skipped.

### The impact tool

`impact` takes `file_path`, `line`, and `character` — a cursor on the symbol to analyze — and reports every named symbol a change to it reaches. Each line carries the symbol's declaration position, its distance in hops from the cursor, and the site that mentions it.

| Field | Meaning |
|---|---|
| `path`, `line`, `character` | The reached symbol's declaration, workspace-relative |
| `name`, `kind` | The symbol the reference lives in |
| `depth` | Hops from the cursor; `1` is a direct reference |
| `reference` | `path:line:character` of the mentioning site |

`findReferences` answers where a name appears. `impact` answers what a change reaches, which needs the walk: a reference is a coordinate, so naming the symbol that reference sits in is what lets the search continue outward to the callers of the callers. It reports imports and type-only uses too, because those are references with no call and a caller-only view would hide them.

Two fields exist so the answer is never silently short. `truncated` is true when the walk hit `maxImpactSymbols`, and `unread` names the documents whose outline or references could not be read, because the walk is incomplete through each of them.

### What the model gets back

Navigation returns one-based locations grouped by file; hover returns normalized text or a no-hover notice; diagnostics return one line per problem in server order, with the severity named (`error`, `warning`, `information`, `hint`) rather than the protocol's number; the outline returns one indented line per symbol; impact returns one line per reached symbol, nearest first. Empty locations, no hover, no diagnostics, no symbols, and an impact walk that reaches nothing are all successful no-result responses.

Results are capped by `maxLocations`, `maxSymbols`, or `maxImpactSymbols` first and by `maxResultChars` last, with omission and truncation markers inside the complete cap; the caps affect only presentation, not the canonical result value.

### Configuration

| Key | Default | Meaning |
|---|---|---|
| `maxLocations` | `100` | Largest number of rendered locations before an omission marker |
| `maxSymbols` | `200` | Largest number of rendered outline symbols before an omission marker |
| `maxImpactSymbols` | `100` | Largest number of symbols an impact walk collects before it reports the answer as truncated |
| `maxResultChars` | `16000` | Largest complete rendered result, including truncation metadata |
| `maxRenameFiles` | `200` | Largest number of files one rename or applied code action may change before it is refused unwritten |
| `maxRenameFileBytes` | `4194304` | Largest file a rename or code action reads and rewrites |
| `timeoutMs` | `60000` | Tool-call timeout budget enforced by `ta-tool-call-timeout-policy`; covers the complete queued open/query/close lifecycle and is not model-configurable |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-lsp) is the exhaustive source for every accepted field.

### Failures and recovery

The tools require a session workspace root (`header.cwd`) with no fallback; absence fails with `LSP_WORKSPACE_REQUIRED` before any query. When no provider handles the file's extension, the query fails with `LSP_UNAVAILABLE`; a server that does not advertise the requested operation fails with `LSP_UNSUPPORTED_OPERATION`; malformed provider payloads remain structured `LSP_MALFORMED_RESPONSE` errors. These surface to the model as error tool results it can read and route on.

An impact walk treats a per-document failure as a gap, not as the end of the answer: a reference query or outline the server refuses is recorded in `unread` and the walk continues through the documents it can read. A single refusal therefore never discards the reach it already found.

A missing cursor is rejected before any request: `line and character are required for <operation>`. A document operation ignores both when supplied, because it answers about the file rather than a position.


-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the tool and where the code realizes them; observable behavior is covered in [Use this package](#use-this-package).

### Design notes

- **Consumer-only.** The query tools runtime-inject only `tools`, `lsp`, and `systemPrompt`, import no provider, and pass only `exec.signal` to the seam. `lsp_rename` and `lsp_code_action` additionally inject `fs`, `executionSafety`, and `editValidation` and write only through them; the server's own `workspace/applyEdit` requests stay rejected by the provider.
- **Coordinate conversion.** `parseLspArgs` validates that `line` and `character` are positive integers and converts them to the seam's zero-based positions; rendered locations convert back to one-based form.
- **Canonical result passthrough.** The tool returns the seam's closed union (`{ kind: 'locations', locations, resolvedWorkspaceUri }` or `{ kind: 'hover', hover }`) so native renderers can inspect every acquired location and zero-based range directly.
- **Execution-world URI rendering.** `renderUri` resolves a `file:` URI against the provider's canonical workspace URI — workspace-relative inside it, URI-derived absolute outside it, verbatim when malformed or not `file:` — never applying host-platform path rules to the session cwd.
- **Caps after rendering.** `maxLocations` bounds the item count first, then `maxResultChars` bounds the complete rendered text including its omission or truncation marker.
- **The impact walk composes what the seam already exposes.** `collectImpact` alternates `findReferences` (where a name appears) with `getFileOutline` (which symbol contains that position), so it needs no call-hierarchy capability and works against any server that can already do both. `enclosingSymbol` picks the innermost containing symbol, because a nested method is the symbol a change reaches while its class is only the container.
- **The walk is breadth-first and identity-keyed.** `depth` is the shortest hop count and the reported order is nearest first; a symbol already entered is never re-entered, which is also what makes a mutually recursive reference graph terminate. Identity is the document plus the start of the identifier.
- **Paths, not URIs, identify documents.** A location arrives as a `file:` URI while a query takes a path, so `LspImpactGraph` converts each URI through the provider's own canonical workspace URI as it goes. Using one identifier form is what keeps a file reached through a reference and the same file named directly a single node.
- **Generic search-card presentation.** `presentLspCall` renders a `{ card: 'generic', kind: 'search', title, locations: [{ path, line }] }` view; the args-derived title carries the operation and one-based cursor, and follow-along focuses the queried line while the title preserves the column. `impact` uses the same card with its own title.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, tool registration, system-prompt section, execution |
| [`src/render.ts`](src/render.ts) | Pure formatting, coordinate conversion, URI resolution, result caps, UI presentation |
| [`src/rename.ts`](src/rename.ts) | The rename: argument parsing, UTF-16 position mapping, edit application, and the transactional write shared with code actions |
| [`src/code-action.ts`](src/code-action.ts) | Code actions: argument parsing, listing, the applicability checks, and applying a titled action |
| [`src/impact.ts`](src/impact.ts) | The impact walk: symbol enclosure, the bounded breadth-first traversal, and its real LSP-backed graph |
| [`src/session-cwd.ts`](src/session-cwd.ts) | Workspace root from the session `header.cwd` |
| — | No runtime invariant companion is published; this stateless adapter contributes tools and prompt sections, while query lifecycle and result relations remain owned by the tool and LSP seams it composes. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the model-facing surface to the seam and the provider.

- [LSP navigation subsystem](../../../docs/subsystems/lsp.md) — operations, coordinates, requests and results, and `LspError` codes.
- [ta-lsp](../lsp/README.md) — the seam this tool queries.
- [ta-lsp-stdio](../lsp-stdio/README.md) — the stdio provider that answers these queries.
- [ta-lsp-defaults](../lsp-defaults/README.md) — the servers TraceAgent mounts when a deployment configures none.
- [lsp group map](../README.md) — the three-package family and its related documentation.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

One system-prompt section (first-party order 2200) positions LSP as a precision aid with the following text, and a second (order 2210) appears only where `lsp_rename` is registered:

##### Verbatim guidance

```markdown
Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration. getDiagnostics and getFileOutline take no cursor: they report a whole file, which is how to check a change for new problems or read a file's structure without opening it. findWorkspaceSymbols takes a query instead of a cursor and finds declarations by name across the whole project; file_path is any source file of that language. Use impact before changing a symbol that may be used widely: it walks references outward and names the symbols a change reaches, nearest first, so a change the model expected to be local does not turn out to be repo-wide.
```

##### Rename guidance

```markdown
To rename a symbol, use lsp_rename rather than editing each occurrence: the language server finds every reference, including ones a text search would miss or get wrong, and every file changes together or none does.
```

#### Token effect

Fixed guidance cost on every request while the plugin is active.

#### KV Cache effect

Prefix-stable while the plugin scope and guidance text are unchanged; activation or disposal may invalidate reuse from this section.

### Tool schema

#### What the model sees

The model sees the generated [`lsp` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-lsp) the generated `impact` schema, the generated `lsp_rename` schema, and the generated `lsp_code_action` schema.

#### Token effect

Fixed schema cost on every request while enabled; the `timeoutMs` budget is never sent to the model.

#### KV Cache effect

Prefix-stable while the visible tool definition and order are unchanged; registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Results

#### What the model sees

File-grouped `path:line:character` location lines or normalized hover text, capped first by `maxLocations` and then by `maxResultChars`; omission and truncation markers are included inside the complete character cap. These caps affect only Native/model presentation, not the canonical value. Empty results use distinct `No results.` / `No hover information.` lines.

#### Token effect

Capped per tool result by `maxResultChars`, with `maxLocations` additionally bounding navigation item count.

#### KV Cache effect

Tool results append after the cached request prefix and do not directly invalidate it.

### UI presentation

#### What the model sees

Nothing. The client renders a generic search card — `{ card: 'generic', kind: 'search', title, locations: [{ path, line }] }` — whose args-derived title carries the operation and one-based cursor; follow-along focuses the queried line while the title preserves the column.

#### Token effect

Zero direct token effect because rendering is client-side only.

#### KV Cache effect

None; UI presentation is outside the model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the tool is a poor fit. They are current package constraints, not a task backlog.

- **UTF-16 cursor coordinates** — columns are exact for the protocol but hard for a model to count around non-BMP characters; an off-symbol position may return empty results, so the prompt explains the convention without encouraging broad LSP use.
- **No cross-server completeness promise** — supported servers may return empty or partial results depending on indexing readiness; the tool promises no completeness across languages or servers.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
