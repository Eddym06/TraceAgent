---
description: "The stdio language-server provider for ctx.lsp: configured server commands, extension mappings, and bounded transient-open queries, for users and maintainers composing local code navigation."
kind: "package-reference"
---

# @eddym06/traceagent-lsp-stdio

English | [Español](README.es.md) | [中文](README.zh.md)

## Summary

Use `ta-lsp-stdio` to give agents definitions, references, implementations, hover, outlines, and diagnostics from explicitly configured local language servers. It maps file extensions to language identifiers, starts one server per workspace on demand, and reads each queried file afresh without retaining document state between queries. Language-server processes and source reads share the mounted filesystem and subprocess environment. The package does not install servers or provide a sandbox: deployments supply commands, mappings, and any required confinement. Queries are serialized per server and workspace, while different workspaces can run in parallel.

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

Mount this provider when a deployment has local language servers — for example `typescript-language-server` — and wants the harness to navigate code through them. It needs filesystem and subprocess providers for the same execution world, plus the `ta-lsp` seam and, for model access, `ta-tool-lsp`.

### Minimal configuration

The `servers` record maps each stable provider id to one server command. The provider resolves every executable at load after credential scrubbing, so a bad entry prevents every provider from registering; processes launch lazily on the first matching query.

```yaml
- name: '@eddym06/traceagent-fs-local'
- name: '@eddym06/traceagent-subprocess-local'
- name: '@eddym06/traceagent-lsp'
- name: '@eddym06/traceagent-lsp-stdio'
  config:
    servers:
      typescript:
        command: typescript-language-server
        args: ['--stdio']
        extensionToLanguage:
          '.ts': typescript
- name: '@eddym06/traceagent-tool-lsp'
```

| Field | Default | Meaning |
|---|---|---|
| `command` | required | Executable to spawn — absolute, or resolved on the child PATH at load; launched without a shell |
| `extensionToLanguage` | required | Lowercase leading-dot extension → LSP language id (e.g. `{ '.ts': 'typescript' }`) |
| `args` | `[]` | Arguments passed to the executable |
| `env` | `{}` | Extra env merged over the credential-scrubbed ambient env; variables matching `KEY`/`PASSWORD`/`SECRET`/`TOKEN` and all `TA_*` names are not forwarded |
| `initializationOptions` | `null` | Static `initialize` options forwarded to the server |
| `configuration` | `null` | Static answer to every `workspace/configuration` item |
| `maxMessageBytes` | `16000000` | Largest single framed message accepted from the server |
| `maxStderrBytes` | `1000000` | Largest stderr tail retained for diagnostics |
| `maxDocumentBytes` | `4000000` | Largest source file this host opens |
| `shutdownTimeoutMs` | `5000` | Graceful `shutdown`/`exit` budget before escalation |
| `killGraceMs` | `2000` | Request-cancel and SIGTERM→SIGKILL escalation grace |
| `pushDiagnosticsQuietMs` | `500` | `getDiagnostics` on a server without pull diagnostics: silence after the latest `textDocument/publishDiagnostics` for the file that ends the wait |
| `pushDiagnosticsTimeoutMs` | `5000` | `getDiagnostics` on a server without pull diagnostics: longest total wait for a publication; none in time yields an empty list |

`servers` must contain at least one entry with non-empty ids; timer budgets (including both push-diagnostics windows) must be positive integers within Node's timer range, and byte caps must be positive. The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-lsp-stdio) is the exhaustive source for every accepted field.

### What a query does

On the first query for a workspace, the provider launches one server process for that workspace and keeps it pooled. Each query reads the current source through `ctx.fs`, opens it in the server (`textDocument/didOpen`), runs the requested operation, and closes it — so the server always sees current text and no document state persists between calls. Queries to one server and workspace run one at a time; different workspaces run in parallel. If the pooled process fails before or during a read-only query, the provider retries that query once on a fresh process.

### Diagnostics from push-only servers

`getDiagnostics` uses the pull request `textDocument/diagnostic` when the server advertises `diagnosticProvider`. Servers that do not, such as `typescript-language-server`, only send `textDocument/publishDiagnostics` notifications after `didOpen`; for those the provider listens for the notifications of the opened file and returns the last one, in the same result format as the pull path. It starts listening before `didOpen`, treats a publication as final once the server stays silent for `pushDiagnosticsQuietMs` (servers often publish syntax errors first and semantic ones later), and stops after `pushDiagnosticsTimeoutMs` in total. If nothing is published before the total budget ends, the result is an empty diagnostic list, not an error, so a raised budget is the remedy for a slow first project load. Notifications for other files are ignored, and a server that fails or an aborted query ends the wait with the failure or abort. Only the publications the server chooses to send are visible: `typescript-language-server` reports unused top-level declarations only for files that are modules (contain an `import` or `export`).

### Observable success and failures

A successful navigation returns normalized locations, and hover returns normalized text or a no-hover notice; `findWorkspaceSymbols` sends `workspace/symbol` with the query, `rename` sends `textDocument/rename` and returns the server's edit per document without applying it, and `getCodeActions` first collects the document's diagnostics (by `textDocument/diagnostic` when the server offers it, otherwise from its publications), sends `textDocument/codeAction` with the ones on the cursor line, and, for an `actionTitle`, resolves that action's edit through `codeAction/resolve` when the server advertises `resolveProvider`. Empty results are successful no-result responses. The query fails when the server does not support the operation (`getDiagnostics` is exempt: it falls back to push diagnostics) or the transient open/close synchronization (`LSP_UNSUPPORTED_OPERATION`), when the source is missing, non-regular, non-UTF-8, oversized, or outside the canonical workspace (rejected before the server starts), or when the server returns a malformed payload (`LSP_MALFORMED_RESPONSE`). A hard-killed harness leaves servers running until they exit on their own — graceful shutdown happens only through service disposal.

### Security boundary

This provider trusts its configured server and adds no sandbox confinement; the server receives the filesystem and process authority of the mounted execution world. It rejects query sources that are missing, non-regular, non-UTF-8, oversized, or canonically outside the workspace before server startup. Result locations may point outside the workspace, but an external path can never become a query source. Mount filesystem and subprocess providers for the same execution world — a split-world composition is invalid.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the provider and where the code realizes them; observable behavior is covered in [Use this package](#use-this-package).

### Design philosophy

- **Generic host, not a catalog.** Deployments configure commands and mappings explicitly; presets belong in `cordis.yml` overlays, not in this package.
- **Compatibility-first transient open.** Every query runs `didOpen` (version 1, full text) → request → `didClose`, so the server always sees current bytes and the first version needs no `didChange`, content cache, or document LRU.
- **Read before spawn.** The source is resolved, contained, and byte-bounded inside the workspace queue before any process is created, so a queued query sees current bytes when its turn starts and an invalid source cannot leave an idle process pooled.
- **One pooled process per canonical workspace.** Instances are single-flighted per `(server id, canonical workspace target)`; a transport failure retries the read-only query once on a fresh process after awaiting disposal.
- **Per-workspace serialization.** One abortable queue per workspace serializes source-read/open/query/close lifecycles; distinct workspaces run in parallel, and a cancellation that fails to stop a server terminates only that instance.
- **Bounded teardown.** Graceful `shutdown`/`exit` escalates through the subprocess provider's managed-range termination procedure; quiescence is confirmed by awaiting that whole range, not by the termination request's outcome.
- **Execution-world pairing.** Servers launch through `ctx.subprocess` with `processId: null` (another machine or PID namespace must not monitor the harness), sources read through `ctx.fs`, and no `fs/observed` event is emitted — only the LSP result is model-visible.
- **Push diagnostics are scoped to one query.** The collector subscribes to the connection before `didOpen`, lives only for that query, and is released in its `finally` block, so no timer or listener outlives the query.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, executable resolution, provider registration, process pooling |
| [`src/host.ts`](src/host.ts) | Workspace canonicalization and bounded source reads through `ctx.fs` |
| [`src/instance.ts`](src/instance.ts) | One server process: initialize handshake, serialized transient-open queries, bounded teardown |
| [`src/connection.ts`](src/connection.ts) | JSON-RPC endpoint: id correlation, outbound requests, inbound server requests, notification and failure subscriptions, stderr cap |
| [`src/push-diagnostics.ts`](src/push-diagnostics.ts) | Push-diagnostics fallback: per-query collector of `publishDiagnostics` with quiet window and total budget |
| [`src/framing.ts`](src/framing.ts) | `Content-Length` framing and a bounded decoder |
| [`src/protocol.ts`](src/protocol.ts) | Wire-type subset: capabilities, locations, hover, text-document synchronization |
| [`src/translate.ts`](src/translate.ts) | Capability checks, UTF-16 negotiation, `Location`/`LocationLink`/hover/workspace-symbol/workspace-edit normalization |
| [`src/abort.ts`](src/abort.ts) | Cancellation helpers fusing caller and disposal signals |
| — | No runtime invariant companion is published; process pools and per-workspace queues are private implementation state, and this provider publishes no independent lifecycle event stream or enumerable snapshot. |

### Protocol behavior

Initialization advertises UTF-16 positions, workspace folders and configuration, markdown/plaintext hover, link support for definition and implementation, `workspace/symbol`, `textDocument/rename` with `documentChanges` but no resource operations, and `textDocument/codeAction` with literal kinds, `isPreferred`, `disabled`, `data`, and resolve support for `edit`, with no dynamic registration; the server's returned capabilities are authoritative. An omitted server `positionEncoding` defaults to `utf-16`; any other value fails the query. The client answers `workspace/configuration` from static config, accepts lifecycle bookkeeping requests, and rejects `workspace/applyEdit` — it never applies edits or runs commands. Navigation maps `Location` directly and `LocationLink` from `targetUri` plus `targetSelectionRange`; hover normalization accepts `MarkupContent` and `MarkedString` shapes, preserves string values, renders language-tagged values as fenced code, and joins arrays with one blank line. A rename's `WorkspaceEdit` prefers `documentChanges` over `changes`, merges edits to the same document, and fails as malformed when it carries a create, rename, or delete operation. Missing results, malformed ranges or positions, and malformed hover encodings fail as structured `LSP_MALFORMED_RESPONSE` errors. The client also advertises `textDocument.publishDiagnostics` support, without which `typescript-language-server` publishes nothing; the push-diagnostics collector matches published URIs to the opened file ignoring percent-encoding and drive-letter case, because that server re-encodes them (`file:///c%3A/...`).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the shared navigation model to the seam and the tool.

- [LSP navigation subsystem](../../../docs/subsystems/lsp.md) — operations, coordinates, requests and results, and `LspError` codes.
- [ta-lsp](../lsp/README.md) — the seam this provider registers against.
- [ta-tool-lsp](../tool-lsp/README.md) — the model-facing tool over the seam.
- [lsp group map](../README.md) — the three-package family and its related documentation.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `ta-tool-lsp`, which surfaces this provider's normalized results while this host contributes no prompt or schema itself.

#### KV Cache effect

No direct invalidation; `ta-tool-lsp` owns request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the provider is a poor fit or needs special operational care. They are current package constraints, not a task backlog.

- **No confinement policy** — this package trusts the configured server and does not sandbox its process; a restricted deployment must supply appropriate process and filesystem providers or a same-world sandbox wrapper.
- **Transient-open compatibility floor** — servers whose synchronization omits open/close (or advertises `None`) are unsupported even if closed-document queries would work; the pinned TypeScript e2e establishes one compatibility floor, not a cross-language claim.
- **Push diagnostics are best-effort timing** — a server that publishes its semantic diagnostics later than `pushDiagnosticsQuietMs` after its syntax diagnostics, or later than `pushDiagnosticsTimeoutMs` in total, yields an incomplete or empty list instead of an error; tune both per server.
- **Per-server and per-workspace serialization latency** — parallel agents sharing one server and workspace queue behind one process; long-lived workspace processes consume memory until disposal.
- **A hard-killed harness orphans language servers** — `initialize.processId: null` removes server-side client-PID monitoring, so servers are cleaned only by graceful service disposal; a SIGKILL'd harness leaves them running until they exit on their own.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
