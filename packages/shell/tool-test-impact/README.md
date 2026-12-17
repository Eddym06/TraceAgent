---
description: "The model-facing test_impact tool for users and maintainers choosing, configuring, or debugging how the agent checks a change quickly: the test files that import the changed files, directly or through other modules, run alone with the project's own runner."
kind: "package-reference"
---

# @eddym06/traceagent-tool-test-impact

## Summary

`ta-tool-test-impact` gives the agent a `test_impact` tool. It asks git which files changed, uncommitted or since a base branch, follows the imports of every test file back to them, and runs only the test files that reach a change, with the project's own runner. The result names each test file with the import chain that ties it to a change, the changed files no test imports, and the end of the run's output.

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

Load this plugin with a shell tool and a file system. It registers the `test_impact` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, and `ctx.fs` services. At call time it needs the `bash` tool (or `pwsh` where `bash` is not registered), `git` on that shell's PATH, and a workspace that is a git repository.

### When to choose it

Choose it for agents that change code in projects whose whole test suite is slow. Without it the agent runs every test after each change, or guesses which test file covers the code it touched and misses the ones that reach it through another module.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-test-impact'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | The shell tool the runs go through; `auto` takes `bash` when it is registered, otherwise `pwsh` |
| `nodeCommand` | `auto` | The Node test command, given the files after it; `auto` picks `npx vitest run`, `npx jest`, or `npx mocha` from the root package.json, else `node --test` |
| `pythonCommand` | `python -m pytest` on Windows, else `python3 -m pytest` | The Python test command, given the files after it |
| `maxFiles` | `20,000` | Most code files read to build the import graph |
| `maxFileBytes` | `1 MiB` | Larger code files are not read |
| `maxTests` | `100` | Most test files run in one call; more are listed and not run |
| `timeoutMs` | `120,000` | Time limit of a run that sets none |
| `maxTimeoutMs` | `1,800,000` | Largest `timeoutMs` a call may ask for |
| `outputLines` | `40` | Most lines of a run's output in the result |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-test-impact) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Without arguments the changes are the uncommitted ones against `HEAD`, untracked files included. `base` compares with the merge base of a branch or commit instead, uncommitted changes included, and `files` names the changes directly. A test file is affected when it changed, when it imports a changed file through any chain of imports, when it sits under a changed `conftest.py`, or when it names a changed data file. JavaScript and TypeScript imports, re-exports, `require`, dynamic imports, and `vi.mock` or `jest.mock` are followed, including imports of the workspace's own packages through their `exports`, `types`, or `main` fields mapped back to the source; Python `import` and `from` statements are followed from the workspace root, `src/`, and the importing file's folder.

The Node and Python test files run in separate calls of the shell tool, with `command` or the configured runner and the files quoted after it, so the sandbox and the approvals apply as they do to a direct command. `run: false` lists the files without running them. A change to a manifest, lockfile, test or TypeScript configuration, or `.env` file is named as one any test can depend on.

### What can go wrong

A workspace that is not a git repository, or a `base` git does not know, returns an error with git's message. More affected test files than `maxTests` returns `too-many` and runs nothing. A run that fails, times out, or moves to the background returns `failed` with what is known.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **One git call.** The changed files, the untracked files, and the workspace's file list come back from one shell call, split by a random marker line, so the same text works in bash and PowerShell.
- **Static imports only.** The graph is built from the text of each file without running it, so it is fast and safe; what it cannot see is named in the result.
- **The shortest reason.** Each test file is shown with the shortest import chain to a change, so the agent can tell why it was picked.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, the git listing, reading the files, the runs, and the model-facing text |
| [`src/graph.ts`](src/graph.ts) | Reading imports, resolving them to workspace files, and walking back from the changes to the test files |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-run-chain](../tool-run-chain/README.md) — the nested shell call this tool shares.
- [tool-perf-profile](../tool-perf-profile/README.md) — measures where a slow test spends its time.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-test-impact) — the exact `test_impact` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why test_impact follows imports instead of running the suite.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_TEST_IMPACT` order.

##### test_impact guidance

```markdown
## test_impact
After you change code, call test_impact to run only the tests that depend on the changed files: it reads the uncommitted changes (or the changes since `base`, such as main), follows imports from the test files to them, and runs those test files with the project's runner. Use it for quick checks while you work; it follows static imports only, so run the whole suite before you finish when it says a shared file changed.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`test_impact` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-test-impact): `base`, `files`, `run`, `command`, and `timeoutMs`.

#### Token effect

Fixed schema cost while `test_impact` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A first line with the changed files and the affected test files, then each test file with why, the changes no test imports, and each run with the end of its output. A change to `src/a.ts`, which `src/b.ts` imports, reads like this.

##### test_impact result

```markdown
test_impact: 3 changed files (uncommitted, against HEAD); 1 of 3 test files depend on them.

Test files that depend on the changes:
- tests/b.test.ts: via src/b.ts → src/a.ts

No test file imports: notes.txt, src/lonely.ts.

Ran `npx vitest run 'tests/b.test.ts'`: it exited with code 0.
Last 1 line of its output:
~~~text
✓ tests/b.test.ts
~~~
```

#### Token effect

Call-dependent and bounded by `maxTests` test files and `outputLines` lines for each run.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Static imports only.** Imports built at run time, path aliases from `tsconfig` `paths`, and plugin loading by name are not followed; a test that reaches a change only that way is missed.
- **Runner arguments.** The test files are passed after the runner as plain paths; a runner that wants another form needs `command`.
- **Git only.** The changes and the file list come from git; other version control systems are not read.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. Each call lists the changes in one nested shell call, reads the code files, and runs the tests in one more nested shell call for each language; the tool keeps no event stream or record of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
