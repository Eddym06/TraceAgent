---
description: "The model-facing LSP tools: six read-only language-server operations — cursor navigation, hover, per-file diagnostics, and a document outline — plus an impact walk that reports which symbols a change reaches, with one-based UTF-16 coordinates and bounded results, for users and maintainers composing model code navigation."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-lsp

English | [中文](README.zh.md)

## Summary

`dsh-tool-lsp` lets a model work with code through two read-only tools. The `lsp` tool has six operations, four answering about a cursor: open a symbol's definition, find references and implementations, or read hover documentation. Two answer about a whole file: `getDiagnostics` reports the problems a server currently sees, and `getFileOutline` gives the file's symbol structure without reading it. Cursor requests use one-based UTF-16 line and character positions. Navigation results are bounded, grouped by file, and labeled when locations are omitted or text is truncated; the document operations have their own caps. The `impact` tool walks references outward from a cursor and names the symbols a change reaches, nearest first, so a change that looks local can be recognized as repo-wide before it is made. Both tools require a configured LSP provider and a session workspace root. Choose them when textual search is ambiguous, when a change needs precise symbol relationships, or when a check needs the compiler's view rather than a text match. Ordinary navigation should continue to use `search` and `read`.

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

`lsp` takes `operation` and `file_path`, plus `line` and `character` for the four cursor operations. `line` and `character` are positive one-based UTF-16 cursor coordinates; an off-symbol position may return no results.

| Operation | Takes a cursor | Answers with |
|---|---|---|
| `goToDefinition`, `findReferences`, `goToImplementation` | yes | `path:line:character` locations, grouped by file |
| `hover` | yes | normalized hover text, or a no-hover notice |
| `getDiagnostics` | no | one line per problem: position, severity, message, and `[source(code)]` |
| `getFileOutline` | no | the symbol tree as an indented list of kind, name, position, and detail |

`findReferences` always includes the declaration, so impact analysis never misses the defining site. Provider choice, language id, workspace root, limits, timeout, and executable stay outside model input.

The two document operations exist because a text search cannot answer either question. `getDiagnostics` is the cheapest check that a change compiles and type-checks once a language server is configured, and `getFileOutline` reads a file's structure at a fraction of the tokens a full read costs.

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
| `timeoutMs` | `60000` | Tool-call timeout budget enforced by `dsh-tool-call-timeout-policy`; covers the complete queued open/query/close lifecycle and is not model-configurable |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-lsp) is the exhaustive source for every accepted field.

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

- **Consumer-only.** The tools runtime-inject only `tools`, `lsp`, and `systemPrompt`, import no provider, and pass only `exec.signal` to the seam.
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
| [`src/impact.ts`](src/impact.ts) | The impact walk: symbol enclosure, the bounded breadth-first traversal, and its real LSP-backed graph |
| [`src/session-cwd.ts`](src/session-cwd.ts) | Workspace root from the session `header.cwd` |
| — | No runtime invariant companion is published; this stateless adapter contributes tools and prompt sections, while query lifecycle and result relations remain owned by the tool and LSP seams it composes. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the model-facing surface to the seam and the provider.

- [LSP navigation subsystem](../../../docs/subsystems/lsp.md) — operations, coordinates, requests and results, and `LspError` codes.
- [dsh-lsp](../lsp/README.md) — the seam this tool queries.
- [dsh-lsp-stdio](../lsp-stdio/README.md) — the stdio provider that answers these queries.
- [lsp group map](../README.md) — the three-package family and its related documentation.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

One system-prompt section (first-party order 2200) positions LSP as a precision aid with the following text:

##### Verbatim guidance

```markdown
Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration. getDiagnostics and getFileOutline take no cursor: they report a whole file, which is how to check a change for new problems or read a file's structure without opening it. Use impact before changing a symbol that may be used widely: it walks references outward and names the symbols a change reaches, nearest first, so a change the model expected to be local does not turn out to be repo-wide.
```

#### Token effect

Fixed guidance cost on every request while the plugin is active.

#### KV Cache effect

Prefix-stable while the plugin scope and guidance text are unchanged; activation or disposal may invalidate reuse from this section.

### Tool schema

#### What the model sees

The model sees the generated [`lsp` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-lsp) and the generated `impact` schema.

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
