---
description: "The model-facing scout tool for users and maintainers choosing, configuring, or debugging the one-call workspace map: languages, manifests and scripts, packages, entry points, docs, CI, and the folder tree."
kind: "package-reference"
---

# @eddym06/traceagent-tool-scout

## Summary

`ta-tool-scout` gives the agent a `scout` tool that maps a workspace in one call: the languages by file count, the root manifests and their scripts, the packages of a monorepo, entry points, docs, CI files, and a folder tree with file counts. The map is kept for the session, so the agent orients itself once instead of with many glob and read calls. It walks through `ctx.fs` within a depth and entry budget, passes over dependency, build, cache, and hidden folders, and reads only manifest files.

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

Load this plugin when the agent starts work in workspaces it has not seen. It registers the `scout` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one.

### When to choose it

Choose it for agents that work across many repositories or in large monorepos, where the first turns would otherwise be spent listing folders and opening manifests. A deployment that always works in one known repository gains little from it.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-scout'
```

| Field | Default | Meaning |
|---|---|---|
| `walkDepth` | `6` | Deepest folder level walked below the mapped folder |
| `maxEntries` | `5,000` | Most files and folders looked at in one walk before it stops |
| `maxChildren` | `25` | Most child folders listed under one folder in the tree |
| `maxPackages` | `40` | Most packages listed |
| `maxManifestBytes` | `262,144` | Largest manifest read; a larger one is named without its facts |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-scout) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

The root manifests it reads are `package.json` (name, scripts, workspaces, `main` and `bin`), `pyproject.toml`, `Cargo.toml`, and `go.mod`; `pnpm-workspace.yaml` members, `Makefile` targets, and `platformio.ini` environments are listed next to other build markers. A folder below the root with one of those manifests is a package. The map for one folder and tree depth is kept per session until `refresh: true` or the session ends; a different `path` or `depth` walks again.

### What can go wrong

A folder that cannot be listed is shown with no files, and a manifest that cannot be read or is larger than `maxManifestBytes` is named without its facts. A walk that reaches `maxEntries` says so in the header and maps what it saw. A `path` outside the workspace or one that is not a folder fails the call.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Read the layout, not the code.** The walk lists folders and reads manifests only; source files stay with `read`, `grep`, and `lsp`.
- **One map per session.** The answer is kept per session, folder, and depth, so a repeated call costs one short note and a model that needs a fresh view asks for it.
- **Bounded by configuration.** Depth, entries, children, packages, and manifest size are `Config` fields, so a deployment over a huge tree can tighten them.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, workspace root, session cache, rendering |
| [`src/walk.ts`](src/walk.ts) | The breadth-first folder walk, skipped folders, and file totals |
| [`src/map.ts`](src/map.ts) | Manifest readers, languages, packages, entry points, docs, CI, the tree, and the formatted map |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-fs-search](../tool-fs-search/README.md) — `glob` and `grep` for the search that follows the map.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-scout) — the exact `scout` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why the map is kept per session.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_SCOUT` order.

##### scout guidance

```markdown
## scout
At the start of work in a workspace you have not seen, call scout once before searching or reading: it returns the languages, manifests and their scripts, packages, entry points, docs, CI, and the folder tree with file counts. The map is kept for the session, so call it again only with refresh: true after folders were added or moved, or with path to look deeper into one folder. It does not read source files; use read, grep, or lsp for that.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`scout` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-scout): `path`, `depth`, and `refresh`.

#### Token effect

Fixed schema cost while `scout` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A header with the file and folder counts, the folders passed over, then the languages, build files, packages, entry points, docs, CI, and the folder tree. A repeated call in the same session returns the same map followed by a line that says it was kept from earlier and that `refresh: true` walks again. A small monorepo reads like this.

##### scout result

```markdown
Map of the workspace: 214 files in 38 folders.
Not walked: .git, node_modules.
Languages: TypeScript 150, Markdown 22, JavaScript 6.

Build and manifests:
- package.json: mono; members: packages/*; scripts: build, test, lint
- pnpm-workspace.yaml (packages/*)

Packages (3):
- packages/core: @mono/core
- packages/cli: @mono/cli; scripts: start
- packages/web: @mono/web; scripts: dev, build

Entry points: packages/cli/src/index.ts, packages/web/index.html.
Docs: README.md, AGENTS.md, docs/ (12 files).
CI: .github/workflows/ci.yml.

Folders:
docs/ (12 files)
packages/ (190 files)
  cli/ (20 files)
  core/ (120 files)
  web/ (50 files)
```

#### Token effect

Data-dependent and bounded by `maxChildren`, `maxPackages`, the tree depth, and the fixed caps on languages, scripts, and entry points.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Manifests are read line by line.** TOML values that span lines or use inline tables are not read; the manifest is still named.
- **Entry points are guessed by name.** Files such as `main.ts` or `index.js` in the first folder levels, plus `main` and `bin` of the root `package.json`, are listed; a project that starts elsewhere shows none.
- **The map is not updated by edits.** A walk kept for the session does not see files added since; `refresh: true` walks again.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool keeps one map per session in memory and publishes no event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
