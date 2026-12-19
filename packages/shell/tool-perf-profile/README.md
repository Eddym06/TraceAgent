---
description: "The model-facing perf_profile tool for users and maintainers choosing, configuring, or debugging how the agent measures slow code: a command run under the Node.js CPU profiler or Python cProfile, summed into a short table of the most expensive functions."
kind: "package-reference"
---

# @eddym06/traceagent-tool-perf-profile

## Summary

`ta-tool-perf-profile` gives the agent a `perf_profile` tool. It runs a command through the shell tool with the Node.js CPU profiler or Python's `cProfile` turned on for every process of that runtime the command starts, then returns one short table of the functions that took the most time, with self time, total time, and file and line. Python rows also count calls. The profiles are read and removed inside the same shell call, so the agent sees a table instead of a profile file it cannot read.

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

Load this plugin with a shell tool. It registers the `perf_profile` tool and a guidance section, and needs the `ctx.tools` and `ctx.systemPrompt` services. At call time it needs the `bash` tool (or `pwsh` where `bash` is not registered), and `node` or `python` on that shell's PATH.

### When to choose it

Choose it for agents that are asked to make code faster. Without it the agent guesses which function is slow, or adds timing prints, runs, reads them, and removes them again.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-perf-profile'
```

| Field | Default | Meaning |
|---|---|---|
| `shell` | `auto` | The shell tool the run goes through; `auto` takes `bash` when it is registered, otherwise `pwsh` |
| `node` | `node` | The Node executable that reads Node profiles |
| `python` | `python` on Windows, else `python3` | The Python executable that reads Python profiles |
| `timeoutMs` | `120,000` | Time limit of a run that sets none |
| `maxTimeoutMs` | `1,800,000` | Largest `timeoutMs` a call may ask for |
| `top` | `15` | Rows shown when a call sets none (1 to 100) |
| `outputLines` | `20` | Most lines of the command's own output in the result |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-perf-profile) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

A call names a `command` and, when the guess is wrong, a `runtime`. Without one, a command that starts with `python`, `py`, `pytest`, `uv`, `poetry`, `pipenv`, `hatch`, `tox`, or `nox` is profiled as Python and anything else as Node. Node is profiled through `NODE_OPTIONS=--cpu-prof`, so child processes, test runners, and CLIs written in Node are covered. Python is profiled through a start-up file on `PYTHONPATH`, so every Python process the command starts writes its own profile. The rows of all processes are added up.

`sort` picks self time (the default) or total time; `top` sets the row count; `filter` keeps only functions whose name or file contains the text, such as `src/` to leave libraries out. The result also gives the command's exit code and the last lines of its output. The run is a nested call of the shell tool, so the sandbox and the approvals apply as they do to a direct command.

### What can go wrong

A command that starts no process of the runtime returns `no-profile` with the likely causes. A profile that cannot be read returns `failed` with the reader's error. A run past its time limit, or one the shell moves to the background, returns `failed` with the last lines of its output; the profile is lost and the agent is told to profile a shorter command.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **One table, not a profile file.** The agent cannot read a `.cpuprofile` or `.prof` file well, so the shell call itself sums them and prints only the top rows.
- **Every process.** Commands that matter, such as a test runner, start more processes than one; the environment turns the profiler on for each of them.
- **The command is not changed.** It is passed through an environment variable and run as written, so the shell sees the same command the agent wrote.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, the runtime guess, reading the script's lines, and the model-facing text |
| [`src/script.ts`](src/script.ts) | The bash and PowerShell scripts that run the command and the summary |
| [`src/helpers.ts`](src/helpers.ts) | The Python start-up file and the Node and Python programs that sum the profiles |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-run-chain](../tool-run-chain/README.md) — the nested shell call this tool shares.
- [tool-trace-resolve](../../fs/tool-trace-resolve/README.md) — maps a bundled file and line back to the source.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-perf-profile) — the exact `perf_profile` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why perf_profile sums the profiles inside the shell call.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_PERF_PROFILE` order.

##### perf_profile guidance

```markdown
## perf_profile
When something is slow, measure before you change code: perf_profile runs a command with the Node.js CPU profiler or Python's cProfile turned on for every process of that runtime it starts (a script, a test runner, a CLI), and returns the functions that took the most time with their file and line. Self time is the function's own code; total time adds what it calls. Profile a short, representative command, such as one benchmark or one slow test, and run it again after a change to compare.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`perf_profile` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-perf-profile): `command`, `runtime`, `sort`, `top`, `filter`, `workdir`, and `timeoutMs`.

#### Token effect

Fixed schema cost while `perf_profile` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A first line with the runtime, the processes profiled, the time measured, and the exit code, then the table and the last lines of the command's output. A Node command that runs a script twice reads like this.

##### perf_profile result

```markdown
perf_profile (node): 2 Node.js processes profiled, 191 ms of CPU samples over 213 ms; the command exited with code 3.
Functions by self time (time in the function's own code; total adds what it calls):
| self ms | self % | total ms | total % | function | where |
|---:|---:|---:|---:|---|---|
| 168 | 87.8% | 168 | 87.8% | busy | app.js:1 |
| 11.3 | 5.9% | 13.6 | 7.1% | compileForInternalLoader | node:internal/bootstrap/realm:385 |
| 2.5 | 1.3% | 2.5 | 1.3% | (program) | (native) |
| 1.2 | 0.6% | 169 | 88.4% | outer | app.js:2 |
| 1.1 | 0.6% | 1.1 | 0.6% | getCLIOptionsFromBinding | node:internal/options:28 |

Command output (last 3 of 62 lines):
~~~text
line 27
line 28
line 29
~~~
```

#### Token effect

Call-dependent and bounded by `top` rows and `outputLines` lines.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No source maps.** Bundled or compiled code shows the built file and line; `trace_resolve` maps them back to the source.
- **Python's main thread.** `cProfile` measures the thread that started it; work in other threads shows only as the time spent waiting on them.
- **Start-up files.** The tool's start-up file on `PYTHONPATH` hides a project's own `sitecustomize`, and a program that starts its own `cProfile` cannot run beside it on Python 3.12 and later.
- **Runners show up too.** Profiling through `npm run` also profiles npm's own process; profile the script directly to leave it out. Whether worker threads write profiles depends on the Node version.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The run is one nested shell call whose profiles are written to and removed from a temporary folder inside that call; the tool keeps no event stream or record of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
