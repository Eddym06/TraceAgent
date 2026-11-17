---
description: "The local language servers TraceAgent mounts by default: a packaged TypeScript server plus PATH-detected providers, for users and maintainers composing local code navigation."
kind: "package-reference"
---

# @eddym06/traceagent-lsp-defaults

## Summary

Use `dsh-lsp-defaults` to give `ctx.lsp` working providers without any deployment configuration. It mounts the TypeScript language server shipped with the package and adds `pyright-langserver` and `clangd` when those executables resolve on `PATH`. Each candidate is one independent provider, so a missing executable or an extension another provider already handles removes that server alone; the harness still starts and the other servers keep working. Servers launch lazily on the first query for their file types.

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

Mount it in the host composition beside the `lsp` seam; the shipped base bundle does. It needs the `subprocess` service to resolve executables, plus the `fs` and `lsp` services that `dsh-lsp-stdio` uses for its own providers.

```yaml
- id: lsp
  name: '@eddym06/traceagent-lsp'
- id: lsp-defaults
  name: '@eddym06/traceagent-lsp-defaults'
```

The TypeScript server covers `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, and `.cjs`. The optional servers cover Python and C/C++:

| Provider | Command | Extensions |
|---|---|---|
| `typescript` | this installation's `typescript-language-server` | TypeScript and JavaScript families |
| `python` | `pyright-langserver --stdio` | `.py`, `.pyi` |
| `c` | `clangd` | `.c`, `.h`, `.cc`, `.cpp`, `.cxx`, `.hpp` |

A deployment that wants a different server disables this row and mounts its own `dsh-lsp-stdio` providers. Extension conflicts are reported per server, so a deployment provider for `.ts` wins by being registered first or by this row being disabled.

<a id="understand-the-implementation"></a>
## Understand the implementation

The packaged server is resolved from its installed package manifest, not from a `node_modules/.bin` shim: the manifest's `bin` entry becomes an absolute path launched with `process.execPath`, so no `PATH` entry or platform-specific shim is required. A server that fails to register is logged and dropped; the remaining candidates are already mounted and are unaffected.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Candidate catalog, packaged-server resolution, per-server mounting and omission |

No runtime invariant companion is published: the providers are `dsh-lsp-stdio` instances and the seam owns their observable registration state.

-----

<a id="further-exploration"></a>
## Further Exploration

- [LSP navigation subsystem](../../../docs/subsystems/lsp.md) — operations, coordinates, requests and results.
- [dsh-lsp-stdio](../lsp-stdio/README.md) — the provider this package mounts, its bounds, and its security boundary.
- [dsh-tool-lsp](../tool-lsp/README.md) — the model-facing tool over the seam.
- [lsp group map](../README.md) — the package family and its related documentation.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-lsp`: this package contributes providers, not prompt text or tool schemas. The `lsp` tool becomes usable for a file type when at least one mounted server handles its extension.

#### KV Cache effect

No direct invalidation; `dsh-tool-lsp` owns request-prefix changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Optional servers depend on the machine** — `pyright-langserver` and `clangd` are registered only when found on `PATH`; installation is the deployment's responsibility, and the packaged TypeScript server is the only guaranteed provider.
- **Extension conflicts are resolved by omission** — a deployment provider that registers an extension first makes the matching default server fail to register, which is logged and dropped; there is no merge of two providers for the same extension.
- **One server per language and workspace** — the providers keep one process per canonical workspace, so long-lived sessions hold their servers until disposal.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
