---
description: "The model-facing api_lookup tool for users and maintainers choosing, configuring, or debugging the lookup of an installed package's version and exported signatures, from Node type declarations or a Python virtual environment."
kind: "package-reference"
---

# @eddym06/traceagent-tool-api-lookup

## Summary

`ta-tool-api-lookup` gives the agent an `api_lookup` tool that answers "what does this library look like here?" from the workspace itself. Given a package name, it finds the copy installed in `node_modules` (walking up from the workspace or a given folder) or in a Python virtual environment, and returns its version and the signatures it exports, read from its type declarations, its `@types` package, its JavaScript entry, or its Python modules. With `symbol` it returns one export in full with its doc comment. The agent writes code against the version that is installed instead of the one it remembers.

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

Load this plugin when the agent writes code against third-party libraries. It registers the `api_lookup` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one.

### When to choose it

Choose it for coding agents in Node or Python projects whose dependencies move faster than the model's training data, such as major versions that renamed or removed functions. An agent that never imports third-party code gains little from it.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-api-lookup'
```

| Field | Default | Meaning |
|---|---|---|
| `maxExports` | `150` | Most exported names listed in one result |
| `maxFiles` | `40` | Most declaration or module files read while following re-exports |
| `maxSignatureChars` | `200` | Most characters of one signature in the list |
| `maxSymbolLines` | `120` | Most lines of one export shown in full |
| `maxFileBytes` | `4,000,000` | Largest file read; a larger one is passed over |
| `pythonEnvFolders` | `.venv`, `venv`, `env` | Virtual environment folders looked in for Python packages |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-api-lookup) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

For Node, the package is the nearest `node_modules/<name>` from the given `path` (or the workspace root) up to the workspace root. Its declarations come from the `exports` map (`types` conditions, subpaths such as `zod/v4` included), then `types` or `typings`, then a `.d.ts` beside `main`; with none, `@types/<name>` is used and named in the header; with neither, the JavaScript entry is read and its ES or CommonJS export names are listed. `export *`, named re-exports, bare `export { … }` of imported names (the shape bundled declaration files use), and the members of an `export =` namespace are followed. For Python, each configured virtual environment is searched under `lib/python*/site-packages` or `Lib/site-packages`, by import name or distribution name; `__all__` gives the public names and their order when it exists.

### What can go wrong

A package that is not installed fails the call with a message that names where it looked and suggests installing it or passing `path`. A re-export walk that reaches `maxFiles` says so, and modules outside the package that it re-exports wholesale are named without their contents. An unknown `symbol` returns the close names it found.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **The installed copy decides.** Everything comes from files in the workspace, never from a registry or the network, so the answer matches what the code will run against.
- **Read declarations, not source.** Signatures come from `.d.ts` heads and Python `def` and `class` lines; bodies are shown only for the one `symbol` asked for.
- **Bounded by configuration.** File count, file size, list length, and line counts are `Config` fields.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, workspace root, the export list, and rendering |
| [`src/node.ts`](src/node.ts) | Finding a Node package, its declaration or JavaScript entry, `@types`, and following re-exports |
| [`src/declarations.ts`](src/declarations.ts) | Reading declarations, re-exports, imports, namespace members, and whole declaration blocks from text |
| [`src/python.ts`](src/python.ts) | Finding a Python package in a virtual environment and reading its public names and blocks |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-scout](../tool-scout/README.md) — the workspace map that names the manifests and packages first.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-api-lookup) — the exact `api_lookup` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why the lookup reads only installed files.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_API_LOOKUP` order.

##### api_lookup guidance

```markdown
## api_lookup
Before you write code against a library API you are not sure of, call api_lookup with the package name (a subpath such as zod/v4 works) to get the version installed in this workspace and the signatures it exports, read from its type declarations in node_modules or from a Python virtual environment. Pass symbol to see one export in full with its doc comment, or filter to list only matching names. Trust what it returns over what you remember of the library: the installed version decides the API.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`api_lookup` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-api-lookup): `package`, `symbol`, `filter`, `path`, and `language`.

#### Token effect

Fixed schema cost while `api_lookup` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A header with the package, version, folder, and the file it read, then one line per exported name with its signature; overloads are folded into a count and an export whose declaration has another name says what it is exported as. With `symbol`, the result is that export's whole declaration with its doc comment in a code block, capped at `maxSymbolLines`. A lookup of a small package reads like this.

##### api_lookup result

```markdown
smol-toml 1.7.1: Node package in node_modules/smol-toml; read from node_modules/smol-toml/dist/index.d.ts
9 exports:
- type TomlTable = { [key: string]: TomlValue; }
- type TomlValue = TomlPrimitive | TomlValue[] | TomlTable
- function parse(toml: string, options?: ParseOptions & { integersAsBigInt: Exclude<IntegersAsBigInt, undefined | false>; }): TomlTable (+1 overloads)
- function stringify(obj: any, { maxDepth, numbersAsFloat }?: { maxDepth?: number; numbersAsFloat?: boolean; }): string
- class TomlDate extends Date
- class TomlError extends Error
- type TomlValue = TomlPrimitive | TomlValue[] | TomlTable (exported as TomlPrimitive)
```

#### Token effect

Data-dependent and bounded by `maxExports`, `maxSignatureChars`, and `maxSymbolLines`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Declarations are read with patterns, not a type checker.** Heads that span unusual layouts can be cut short; the list still names every export it finds.
- **`export =` is followed one level.** The members of the exported namespace are listed; nested namespaces inside it are listed as names.
- **Node and Python only.** Rust crates, Go modules, and other ecosystems are not looked up.
- **No class members in the list.** A class or interface is one line; `symbol` shows its body.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool reads files on each call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
