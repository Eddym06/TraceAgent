---
description: "The model-facing migrate_check tool for users and maintainers choosing, configuring, or debugging the check of a dependency upgrade: the installed changelog's notes between two versions and the project code that uses the names its breaking notes mention."
kind: "package-reference"
---

# @eddym06/traceagent-tool-migrate-check

## Summary

`ta-tool-migrate-check` gives the agent a `migrate_check` tool for the step after a dependency upgrade. Given the package and the version the project used before, it reads the changelog that ships with the installed copy, keeps the notes after the old version up to the installed one, marks those that say something breaks, is removed, renamed, or deprecated, and lists the lines of the project that use the names those notes mention. The agent fixes those places before it runs the tests.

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

Load this plugin when the agent upgrades dependencies in Node or Python projects. It registers the `migrate_check` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. A session's branch view (`workspace-branch-view`) is used as the root when the session has one. It finds installed packages with [tool-api-lookup](../tool-api-lookup/README.md)'s lookup, so both read the same copy.

### When to choose it

Choose it for coding agents that bump library versions, such as dependency update tasks or a fix that needs a newer release. It reads only files already in the workspace, so the new version has to be installed first.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-migrate-check'
```

| Field | Default | Meaning |
|---|---|---|
| `maxFiles` | `5000` | Most code files read while looking for imports of the dependency |
| `maxFileBytes` | `524,288` | Largest code file read; a larger one is passed over |
| `maxChangelogBytes` | `4,194,304` | Largest changelog or package file read |
| `maxNotes` | `60` | Most notes listed in one result |
| `maxPlaces` | `60` | Most lines of code listed in one result |
| `maxNoteChars` | `300` | Longest note before it is cut |
| `maxCodeChars` | `160` | Longest line of code before it is cut |
| `skipFolders` | `node_modules`, `dist`, `build`, … | Folders never searched for code, besides hidden ones |
| `pythonEnvFolders` | `.venv`, `venv`, `env` | Virtual environment folders looked in for Python packages |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-migrate-check) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

The package is found the way `api_lookup` finds it: the nearest `node_modules/<name>` from `path` (or the workspace root) up, then each virtual environment's `site-packages`. The changelog is the first `CHANGELOG`, `CHANGES`, `HISTORY`, `NEWS`, `RELEASES`, or `RELEASE_NOTES` file (any case, `.md`, `.markdown`, `.txt`, or `.rst`) that holds version sections, in the package folder for Node, and in the `.dist-info` folder and then the module folder for Python, with the distribution's `METADATA` description last. A section starts at a Markdown or underlined heading, or a short unindented line, that opens with a version (`4.0.0`, `v4.0.0`, `[4.0.0](link)`, `Version 4.0.0`, `name@4.0.0`); `Unreleased` sections are left out. `to` defaults to the installed version, and versions compare the way semver orders them. Only the names inside backticks or written as `name()` in breaking notes are searched for, as whole identifiers, in the code files that import the package.

### What can go wrong

A package that is not installed fails the call. A copy with no changelog, or a changelog with no entry in range, returns a status that says so and where it looked. A `to` newer than the installed copy is answered from the installed changelog with a warning. A listed line is a lead: a name such as `parse` can belong to another library.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **The installed copy decides.** The notes come from the changelog shipped with the installed version, never from a registry or the network.
- **Breaking notes drive the search.** Only names in notes that say something breaks or goes away are looked for, so the list stays short.
- **Bounded by configuration.** File counts, file sizes, and list lengths are `Config` fields.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, finding the package and its changelog, the code walk, and rendering |
| [`src/changelog.ts`](src/changelog.ts) | Version parsing and ordering, splitting a changelog into sections and notes, breaking notes, and mentioned names |
| [`src/usage.ts`](src/usage.ts) | Import patterns for Node and Python and the lines that use a name |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-api-lookup](../tool-api-lookup/README.md) — the signatures the installed version exports, for the places this tool lists.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-migrate-check) — the exact `migrate_check` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why the check reads the installed changelog.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_MIGRATE_CHECK` order.

##### migrate_check guidance

```markdown
## migrate_check
After you upgrade a dependency, call migrate_check with the package and the version the project used before (`from`). It reads the changelog that ships with the installed copy, keeps the notes of the versions after `from` up to the installed one, marks those that say something breaks, is removed, renamed, or deprecated, and lists the lines of this project that use the names those notes mention. Fix those places first, then run the tests; a name it lists is a lead to check, not proof of a break.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`migrate_check` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-migrate-check): `package`, `from`, `to`, `path`, `language`, and `all`.

#### Token effect

Fixed schema cost while `migrate_check` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A header with the package, the two versions, and the changelog read, a line with the versions in range and how many notes say something breaks, the lines of code that use a name those notes mention, then the breaking notes newest first; the other notes are counted, or listed with `all`. A check after a library moved from 3.0.0 to 4.0.0 reads like this.

##### migrate_check result

```markdown
migrate_check: demo-lib 3.0.0 → 4.0.0 (the installed version); notes from node_modules/demo-lib/CHANGELOG.md.
2 versions in range (4.0.0, 3.1.0): 5 notes, 3 of them about something that breaks, is removed, renamed, or deprecated.

Code that uses a name those notes mention: 4 places in 2 of the 2 files that import demo-lib.
- src/main.ts:1 (`parse`, `oldParse`): import { parse, oldParse } from 'demo-lib'
- src/main.ts:3 (`parse`): const value = parse('1')
- src/main.ts:4 (`oldParse`): const old = oldParse(value)
- src/other.js:2 (`createParser`, `strict`): lib.createParser({ strict: true })

Notes about something that breaks or goes away, newest first:
- 4.0.0: `parse` now throws on empty input.
- 4.0.0: The `strict` option moved to `createParser()`.
- 3.1.0: Deprecate `oldParse()`; use `parse` instead.

2 other notes in range are not shown; pass all: true to list them.
```

#### Token effect

Data-dependent and bounded by `maxNotes`, `maxPlaces`, `maxNoteChars`, and `maxCodeChars`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Breaking notes are found by wording.** A note marked breaking only by a label the patterns do not know is counted with the other notes; `all` lists those too.
- **Names, not meaning.** A listed line uses a mentioned name; whether its behavior changed is for the agent to check, for example with `api_lookup`.
- **Shipped changelogs only.** Packages that keep release notes only on the web return `no-changelog`.
- **Node and Python only.** Other ecosystems are not looked up.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool reads files on each call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
