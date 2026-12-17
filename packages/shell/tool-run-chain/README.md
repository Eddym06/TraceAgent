---
description: "The model-facing run_chain tool for users and maintainers choosing, configuring, or debugging several shell commands per call with run rules, parallel steps, recipes, and one trimmed report."
kind: "package-reference"
---

# @eddym06/traceagent-tool-run-chain

## Summary

`ta-tool-run-chain` gives the agent a `run_chain` tool that runs several shell commands in one call. Each step has a rule (run on success, on failure, or always), independent steps run in parallel, and the answer is one summary line plus the trimmed output of the steps that failed, with their error lines kept. Recipes cover `git_status` as a clean list, `verify` with the project's own checks, and `commit`. Every step is a nested call of the `bash` or `pwsh` tool, so sandbox, approvals, and checkpoints still apply.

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

Load this plugin next to `ta-tool-bash` or `ta-tool-pwsh` when the agent often runs commands one after another: build then test, a git sequence, or the project checks. It registers the `run_chain` tool and a guidance section, and needs the `ctx.tools` and `ctx.systemPrompt` services. The `verify` recipe also reads the workspace manifests through `ctx.fs`.

### When to choose it

Choose it when a turn would otherwise spend several shell calls on commands whose order and failure handling are known in advance. A single command, an interactive program, or a long background job stays with the shell tool itself.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-bash'
- name: '@eddym06/traceagent-tool-run-chain'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | Shell tool each step runs through; `auto` picks `bash` when it is registered for the agent and `pwsh` otherwise |
| `maxSteps` | `20` | Most steps one call may hold |
| `stepTimeoutMs` | `120,000` | Timeout of a step that names none; at or under the shell tool's move-to-background time, a step stays in the foreground |
| `passedOutputLines` | `12` | Lines kept from a passed step's output when no recipe report replaces it; `0` hides passed output |
| `failedOutputLines` | `60` | Lines kept from a failed step's output: the head, the tail, and every error-looking line the budget allows |
| `maxListedPaths` | `40` | Paths listed per group in the `git_status` report |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-run-chain) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Steps run in order. A step joins the step before it when it sets `parallel: true`, and a group starts only after the previous group has finished. A step with the default rule `success` is skipped after any failure, `failure` runs only after one, and `always` runs either way, so a cleanup step can follow a failing test. The `verify` recipe reads package.json scripts (a type check, `lint`, and `test`, run through the lockfile's package manager), pyproject.toml (ruff, mypy, pytest), Cargo.toml, and go.mod at the workspace root; its type check and lint run together and its tests run after them either way. The `commit` recipe stages the named `paths` when given, commits with the message quoted for the shell, and reports the hash, the subject, and the changed files.

### What can go wrong

A step that the sandbox denies, that times out, or that the shell tool moved to the background counts as failed and carries a note that says so. A call that is cancelled stops between groups and ends as an aborted call. `verify` on a root with no manifest it knows ends with an error that asks for explicit steps.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Nested dispatch, never a second shell.** Each step goes through `ctx.tools.execute` with the chain call as its parent and root, so every policy that guards a direct shell call guards each step, and the tool adds no process handling of its own.
- **One approval for one chain.** `ta-permission-presets` asks once for a `run_chain` call, reads every step's command for the confirm-before rules (a `git push` in the middle of a chain still asks), and lets the steps of an approved chain run without a second ask.
- **Readable results first.** Passed steps collapse to one line each; failed steps keep their head, tail, and error lines; recipes replace raw git output with a short report.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, nested dispatch, result rendering |
| [`src/chain.ts`](src/chain.ts) | Step groups, run rules, output trimming, summary and step lines |
| [`src/git.ts`](src/git.ts) | Shell quoting and the porcelain v2 status reader and report |
| [`src/recipes.ts`](src/recipes.ts) | The `git_status`, `commit`, and `verify` step lists |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-bash](../tool-bash/README.md) — the shell tool each step runs through on POSIX.
- [tool-pwsh](../tool-pwsh/README.md) — the shell tool each step runs through on Windows.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-run-chain) — the exact `run_chain` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why the chain dispatches nested shell calls.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the shell tool's order, so it sits next to the `bash` or `pwsh` guidance whenever this package is mounted.

##### run_chain guidance

```markdown
Use run_chain instead of several bash or pwsh calls when you would run commands one after another or check several things at once. Each step has a rule: run "success" (the default) runs it only if no earlier step failed, "failure" only if one did, "always" either way; parallel: true starts a step together with the one before it, for independent commands such as a type check and a lint. The result is one summary line, one line per step, and the trimmed output of each step that failed, with its error lines kept. Recipes: git_status gives branch, upstream, and staged, unstaged, untracked, and conflicted files as a short list; verify runs the project's own type check, lint, and tests from its manifests; commit (message, optional paths to stage) commits and reports the hash and files. Every step goes through the same sandbox and approvals as a single shell command; a step that needs wider access is retried alone with that shell tool.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`run_chain` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-run-chain): `steps` (each with `command`, `description`, `run`, `parallel`, `workdir`, `timeoutMs`), `recipe`, `message`, `paths`, and `workdir`.

#### Token effect

Fixed schema cost while `run_chain` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

One summary line, one line per step, an optional recipe report, then a section per shown step with its trimmed output and any note. A failed lint step in a two-step chain reads like this.

##### run_chain result

```markdown
2 steps: 1 passed, 1 failed, 0 skipped (2.4 s)
ok 1. pnpm run typecheck (2.1 s)
FAILED 2. pnpm run lint, exit 1 (1.3 s)

--- 1. pnpm run typecheck
Done.

--- 2. pnpm run lint (exit 1)
src/a.ts:3:7 error 'x' is never used
```

#### Token effect

Data-dependent and bounded: `passedOutputLines` and `failedOutputLines` cap each step, and a recipe report replaces passed output.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Steps share no shell state.** Each step is a fresh shell call, so a `cd` or an exported variable does not carry to the next step; use `workdir` or put dependent commands in one step.
- **No background steps.** A step that the shell tool moves to the background counts as failed; long jobs belong to the shell tool's `run_in_background`.
- **`verify` reads only the workspace root.** A monorepo package's own checks need explicit steps with `workdir`.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. Each call runs its steps through the shell seam and keeps nothing between calls, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
