---
description: "The model-facing ci_doctor tool for users and maintainers choosing, configuring, or debugging how the agent reads failed GitHub Actions runs: only the failed jobs' errors, each compared with the default branch."
kind: "package-reference"
---

# @eddym06/traceagent-tool-ci-doctor

## Summary

`ta-tool-ci-doctor` gives the agent a `ci_doctor` tool for failed GitHub Actions runs. It finds the newest commit's failed runs of a branch, pull request, or run with the GitHub CLI, keeps only the failed jobs' logs, cleans them, and lists each error with its test, file, and line. Each error is marked new, already failing on the default branch, also failing on other branches, or likely flaky, so the agent fixes what the branch broke.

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

Load this plugin with a shell tool. It registers the `ci_doctor` tool and a guidance section, and needs the `ctx.tools` and `ctx.systemPrompt` services, plus the `bash` tool (or `pwsh` where `bash` is not registered) and a signed-in `gh` when a call runs. With a file system service it also reads logs that the shell tool cut, from their spill file.

### When to choose it

Choose it for agents that open pull requests or fix CI. Without it the agent reads whole CI logs, thousands of lines of setup, timestamps, and colour codes, and cannot tell an error its branch caused from one that fails on the default branch too.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-ci-doctor'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | The shell tool the `gh` commands run through; `auto` takes `bash` when it is registered, otherwise `pwsh` |
| `timeoutMs` | `90,000` | Time limit of each `gh` command |
| `listRuns` | `30` | How many of the branch's latest runs are read to find the newest commit's runs |
| `maxRuns` | `3` | Most failed runs read in one call |
| `baselineRuns` | `2` | Most failed runs on other branches compared with, when the workflow has not run on the default branch |
| `maxErrorsPerJob` | `8` | Most errors shown per job |
| `detailLines` | `4` | Most explaining lines shown under an error |
| `tailLines` | `15` | Lines shown from the end of a job whose log names no error |
| `maxLogBytes` | `64 MiB` | Largest log read in full from the shell's spill file |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-ci-doctor) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Without arguments the tool reads the current branch; `branch`, `pr`, or `run` (an id or a run URL) choose another target, and `workdir` picks the folder `gh` runs in. For a branch, only the newest commit's latest run of each workflow counts, so an older failure that a later push fixed is not reported. Each failed run's errors are compared with the same workflow's latest run on the default branch, or, when it has not run there, with its latest failed runs on other branches. Errors are matched by kind, file, and title with numbers, hashes, and temporary folder names taken out. Network errors, timeouts, runner shutdowns, server errors, and benchmark files count as likely flaky. The tool recognizes vitest, jest, pytest, Go, TypeScript, linter, Rust panic, and gate-runner lines and GitHub's own error annotations; a job with none of them shows its last lines. A workflow that never started is named with its URL. Each `gh` command is a nested call of the shell tool, so the sandbox and the approvals apply, and a permission preset asks once for the call.

### What can go wrong

A missing or signed-out `gh`, a folder outside a GitHub repository, or a detached checkout without `branch`, `pr`, or `run` fails with the command's own message and how to fix it. A command that runs past `timeoutMs` or moves to the background fails with that reason.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Errors, not logs.** The log is cut to the lines that name a failure and the few lines that explain each one, so the result stays small on a run with thousands of lines.
- **Compared before reported.** An error that already fails on the default branch is not the branch's fault; saying so up front keeps the agent from chasing it.
- **The shell's own rules.** Every `gh` and `git` command runs through the deployment's shell tool, like the steps of `run_chain`.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, the `gh` commands, the comparison, and the model-facing text |
| [`src/parse.ts`](src/parse.ts) | Splitting a failed-job log into jobs, cleaning it, finding its errors, and classifying them |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-run-chain](../tool-run-chain/README.md) — the nested shell call this tool shares.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-ci-doctor) — the exact `ci_doctor` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why ci_doctor is a tool of its own.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_CI_DOCTOR` order.

##### ci_doctor guidance

```markdown
## ci_doctor
When GitHub Actions fails on a branch or pull request, call ci_doctor before reading any CI log. It reads only the failed jobs of the newest commit (the current branch by default; or pass branch, pr, or a run id or URL), and lists each error with its test, file, and line, marked new, already failing on the default branch, failing on other branches too, or likely flaky. Fix the new ones; report the others instead of chasing them. It needs the GitHub CLI (gh) signed in.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`ci_doctor` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-ci-doctor): `run`, `branch`, `pr`, and `workdir`.

#### Token effect

Fixed schema cost while `ci_doctor` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

The failed workflows of the newest commit, what each was compared with, and each failed job's errors with their verdicts. A pull request that broke one test reads like this.

##### ci_doctor result

```markdown
CI on fix-tax at 3f2a9c1: 1 of 3 workflows failed (CI).

## CI (run 4815162342, failure): 2 failed jobs
Its latest run on main failed too (run 4815160001); errors seen there are marked.

### node 24 / tests
- new: src/price.spec.ts:14 price > adds the tax
    AssertionError: expected 114.99 to be 120
    - Expected
    + Received
- likely flaky: tests/fetch.spec.ts:9 downloads the rates
    Error: connect ETIMEDOUT 10.0.0.1:443

### node 24 / typecheck
- already failing on the default branch: src/legacy.ts:3 TS2322: Type 'string' is not assignable to type 'number'.

Errors: 1 new, 1 already failing on the default branch, 0 also failing on other branches, 1 likely flaky.
Whole log of a run: gh run view <run> --log-failed.
```

#### Token effect

Run-dependent and bounded by `maxRuns`, `maxErrorsPerJob`, `detailLines`, and `tailLines`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **GitHub Actions only.** Other CI services have no comparable command line, so they are not read.
- **Matching by text.** An error whose message changes between runs, such as one that names a random port, can read as new.
- **One comparison run on the default branch.** A test that fails there only sometimes can read as new when that run passed.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool runs shell calls per call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
