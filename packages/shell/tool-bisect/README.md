---
description: "The model-facing bisect tool for users and maintainers choosing, configuring, or debugging how the agent finds the commit that introduced a bug with git bisect, without touching the user's working tree."
kind: "package-reference"
---

# @eddym06/traceagent-tool-bisect

## Summary

`ta-tool-bisect` gives the agent a `bisect` tool that finds the commit that broke something. The agent passes a command that fails on the bug, a good commit, and optionally the bad one and a setup command. The tool checks both ends, runs `git bisect run` in a detached worktree of its own, and returns the first bad commit with its message, author, changed files, diff, and the command's output there. The user's files, index, and branch are never touched.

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

Load this plugin with a shell tool. It registers the `bisect` tool and a guidance section, and needs the `ctx.tools` and `ctx.systemPrompt` services, plus the `bash` tool (or `pwsh` where `bash` is not registered) when a call runs.

### When to choose it

Choose it for agents that fix regressions in git repositories: a test that passed in the last release and fails now, a build that broke somewhere in the last hundred commits, a page that got slow. Without it the agent checks out commits by hand, which moves the user's branch and leaves their tree in a detached state if the turn ends early.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-bisect'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | The shell tool the bisect runs through; `auto` takes `bash` when it is registered, otherwise `pwsh` |
| `timeoutMs` | `120,000` | Time limit for a bisect that sets none; keep it at or under the shell tool's move-to-background wait |
| `maxTimeoutMs` | `1,800,000` | Longest time limit a call may ask for |
| `diffLines` | `200` | Most lines of the first bad commit's diff in the result |
| `outputLines` | `40` | Most lines of the command's output in the result |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-bisect) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

The command runs in the same folder of each checked-out commit as the call's working directory is in the repository, so a command written for a package folder keeps working. Exit 0 means good, 125 skips the commit, and any other exit means bad; an exit above 127 counts as bad instead of stopping the bisect. A setup command runs before the command at each commit, and when it fails the commit is skipped. Before bisecting, the tool runs the command at both ends: a command that passes at the bad end or fails at the good end is reported with its output, so the agent learns its command does not reproduce the bug. When skipped commits leave several candidates, all of them are listed. The result lists at most 50 changed files and cuts diff and output lines at 400 characters, so a minified file cannot flood it. The whole run is one nested call of the shell tool, so the sandbox, the approvals, and the hooks apply to it, and a permission preset asks once for the call, reading the command and the setup for its confirm rules.

### What can go wrong

A ref that is not a commit, a good commit that is not an ancestor of the bad one, or a folder outside a git repository fails with a one-line reason before anything is checked out. A bisect that runs past its time limit reports that it timed out with the output so far. A bisect whose time limit is longer than the shell tool's move-to-background wait may move to the background; the result then names the job to read with `job_output`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **The user's checkout stays theirs.** The bisect runs in a worktree created with `git worktree add --detach` under the repository's git directory, and bisect state is per worktree, so the user's branch, index, files, and any bisect of their own are untouched. The worktree and its folder are removed when the script exits, also on failure.
- **One shell call, the shell's own rules.** The script is dispatched as one nested call of the deployment's shell tool, like the steps of `run_chain`, so sandboxing, approvals, and output handling are the shell tool's.
- **The script's lines cannot be forged by the command.** Each call prints its report lines behind a random marker, and everything after the output marker is read as the command's output.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, the nested shell call, and reading its result |
| [`src/script.ts`](src/script.ts) | The bash and PowerShell scripts that check the ends, run `git bisect run`, and print the report |
| [`src/report.ts`](src/report.ts) | Parsing the script's report and writing the model-facing text |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-run-chain](../tool-run-chain/README.md) — the same nested shell call pattern for several commands.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-bisect) — the exact `bisect` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why bisect is a tool of its own.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_BISECT` order.

##### bisect guidance

```markdown
## bisect
When something worked at an older commit and fails now, use bisect instead of checking out commits by hand. Give it a command that exits 0 when the code is good and non-zero when the bug is there (exit 125 skips a commit), a good commit, and optionally the bad one (HEAD by default) and a setup command such as an install or build that runs at each commit first. It runs `git bisect` in a separate worktree, so your files, index, and branch stay as they are, and returns the first bad commit with its message, author, files, diff, and the command's output there. Make the command fast and specific to the bug: one test, not the whole suite.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`bisect` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-bisect): `command`, `good`, `bad`, `setup`, `workdir`, and `timeoutMs`.

#### Token effect

Fixed schema cost while `bisect` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

The first bad commit with the range and the number of commits tested, its author, date, and message, its files, its diff, and the end of the command's output there. A price regression reads like this.

##### bisect result

```markdown
First bad commit: db21aa22436cac9ee96240c8f11bc6b4935d1f19 (38 commits after v1.4.0 up to HEAD), found by running the command at 7 commits.
Author: Ana Ruiz <ana@example.com>
Date: 2026-12-17

    Use the reduced tax rate

    Finance asked for the 2027 rate.

Files:
 src/price.js | 4 ++--
 1 file changed, 2 insertions(+), 2 deletions(-)

Diff:
~~~diff
diff --git a/src/price.js b/src/price.js
index f0934ed..0b7da2f 100644
--- a/src/price.js
+++ b/src/price.js
@@ -1,3 +1,3 @@
-export const rate = 0.2
+export const rate = 0.15
 export const total = (n) => n * (1 + rate)
-// rev 22
+// rev 23
~~~

Command output at that commit (end):
~~~text
total(100) = 114.99999999999999
expected 120
~~~
```

#### Token effect

Commit-dependent and bounded by `diffLines` and `outputLines`.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **A long bisect blocks the call.** A run longer than the shell tool's move-to-background wait moves to the background and its report comes back raw through `job_output`.
- **Untracked files are not in the worktree.** A command that needs a local `.env` or a build cache must recreate it in `setup`.
- **The PowerShell script is checked as text in the tests**, since the container that runs them has no `pwsh`.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The tool runs one shell call per call and keeps no state or event stream of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
