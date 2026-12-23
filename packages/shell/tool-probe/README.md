---
description: "The model-facing probe tool for users and maintainers choosing, configuring, or debugging how the agent tries code quickly: a Node, TypeScript, or Python process kept for the session, and one-off builds of C, C++, Go, Rust, and Java snippets."
kind: "package-reference"
---

# @eddym06/traceagent-tool-probe

## Summary

`ta-tool-probe` gives the agent a `probe` tool for trying code. A Node process (which also runs TypeScript) and a Python process stay alive for the session, so variables, imports, and loaded data are kept between calls, and each call shows its output and the value of its last expression. The processes run in the workspace under the session's access mode, and close when the session ends, after a quiet spell, on a timeout, on `reset`, or when the access mode changes. C, C++, Go, Rust, and Java snippets are built and run once through the shell tool.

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

Load this plugin with a shell tool. It registers the `probe` tool and a guidance section, and needs the `ctx.tools`, `ctx.systemPrompt`, `ctx.subprocess`, and `ctx.sandboxPolicy` services. Under any access mode but `danger-full-access` it also needs a sandbox provider (`ctx.sandbox`) to confine the live processes. Compiled languages need the `bash` tool (or `pwsh` where `bash` is not registered) and the compiler on its PATH.

### When to choose it

Choose it for agents that write code against libraries, parsers, or data they have not seen. Without it the agent writes a scratch file, runs it with the shell, reads the result, and starts over for every question, loading the same data again each time.

### Minimal configuration

```yaml
- name: '@eddym06/traceagent-tool-probe'
```

| Field | Default | Meaning |
|---|---|---|
| `node` | `node` | The Node executable for `node` and `typescript` |
| `python` | `python` on Windows, else `python3` | The Python executable |
| `timeoutMs` | `30,000` | How long one call waits by default |
| `maxTimeoutMs` | `600,000` | Largest `timeoutMs` a call may ask for |
| `idleMs` | `900,000` | A live process with no call for this long is closed |
| `maxOutputChars` | `12,000` | Most characters shown per stream; the middle of a longer one is cut |
| `shell` | `auto` | The shell tool that builds and runs compiled languages; `auto` takes `bash` when it is registered, otherwise `pwsh` |
| `compiled` | see below | How each compiled language is built and run, field by field over the defaults |

The compiled defaults are `cc -O0` for `c`, `c++ -std=c++17 -O0` for `cpp`, `go build` for `go`, `rustc` for `rust`, and `javac` then `java -cp` for `java` (the snippet is `Main.java`). The placeholders `{src}`, `{bin}`, and `{dir}` stand for the source file, the built program, and the temporary folder.

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-tool-probe) is the exhaustive source for every accepted field and its JSDoc.

### What the agent can rely on

Each call names a `language` and its `code`. In Node and TypeScript, top-level declarations persist to the next call, `require` resolves from the workspace, `await import()` works, and code that uses top-level `await` is run in an async wrapper whose last expression is the value (its declarations stay local). TypeScript types are stripped by Node itself. In Python, the last expression's `repr` is the value, and top-level `await` runs on an event loop kept for the session. An exception shows as the call's error with the stack cut to the snippet's own frames, and the process keeps its state. Calls of one session run one at a time. `reset: true` closes the named language's process, or every process, before the code runs. Each result says when a new process was started and why the earlier state is gone.

For compiled languages, the source is written to a temporary folder in the shell call itself, built, and run once; a failed build shows the compiler's output, and the folder is removed at the end. The shell call is a nested call of the shell tool, so the sandbox and the approvals apply as they do to a direct call.

### What can go wrong

A missing executable fails with the spawn error and the setting that names it. A missing sandbox provider under a confining access mode fails before anything starts. A live snippet that takes longer than the call waits keeps running and keeps the process's state: `wait: true` collects it, other code is refused until then, and `reset: true` or the idle limit stops it. A cancelled call and a snippet that ends the process (`process.exit`, `sys.exit`, a crash) close the process; the result says the state is gone. A compiled snippet that the shell moves to the background fails and asks for a shorter task.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **State is the point.** A data file loaded or a client built once stays there, so the next question costs one call.
- **The shell's access mode.** The live processes are confined through the same sandbox provider and mode as the shell, and closed when the mode changes, so a process started with more access does not outlive it.
- **Plain processes.** One small driver per language reads one request per line and answers with a marked line, so output, errors, and the value stay apart without a debugger protocol.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, argument checks, the per-session processes, compiled runs, and the model-facing text |
| [`src/process.ts`](src/process.ts) | One live process: the request protocol, buffered output, timeouts, cancels, and exits |
| [`src/drivers.ts`](src/drivers.ts) | The Node and Python driver programs |
| [`src/compiled.ts`](src/compiled.ts) | The bash and PowerShell scripts that build and run a compiled snippet |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-run-chain](../tool-run-chain/README.md) — the nested shell call this tool shares.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-probe) — the exact `probe` argument schema.
- [Faster, surer agent tools Agent Note](../../../.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md) — why probe keeps live processes.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

The plugin registers one guidance section at the `TOOL_PROBE` order.

##### probe guidance

```markdown
## probe
`probe` runs a snippet of `node`, `typescript`, or `python` in a process that stays alive for this session, so variables, imports, and loaded data are kept between calls; the last expression's value is shown. Use it to check how a library or API behaves, try a regex or a parser on real input, or explore data, instead of writing a scratch file and running it with the shell. In Node and TypeScript, a top-level `const` or `let` cannot be declared twice: assign again or use `var`; load packages with `require` or `await import()`, and declarations in code that uses top-level `await` stay local. `c`, `cpp`, `go`, `rust`, and `java` (a `public class Main`) are built in a temporary folder and run once through the shell tool. The processes run in the workspace under the same access mode as the shell, and close when the session ends, after a long idle time, on a timeout, or with `reset: true`. Keep servers, long jobs, and changes to project files on the shell tool.
```

#### Token effect

Fixed cost while the package is mounted.

#### KV Cache effect

Prefix-stable; the section text does not change between turns.

### Tool schema

#### What the model sees

The generated [`probe` schema](../../../docs/tool-catalog.md#eddym06traceagent-tool-probe): `language`, `code`, `reset`, and `timeoutMs`.

#### Token effect

Fixed schema cost while `probe` is visible.

#### KV Cache effect

Prefix-stable while the schema remains unchanged.

### Tool results

#### What the model sees

A first line with the language, the call number, and the time taken, then the output streams, the value, and any error. A second call that reads data the first one loaded reads like this.

##### probe result

```markdown
python, call 2, 4 ms
stdout: 3 rows
value: ['alice', 'bob', 'carol']
```

#### Token effect

Call-dependent and bounded by `maxOutputChars` per stream.

#### KV Cache effect

Append-only tool results follow the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **TypeScript types are stripped, not checked.** A type error shows only when it breaks at run time; the project's type checker stays the place for that.
- **One process per engine.** Node and TypeScript share a process; two tasks in one session that want separate state call `reset` between them.
- **Compiled languages keep no state.** Each call builds and runs from scratch.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published. The live processes are plain child processes owned by the session's agent and closed with it; the tool keeps no event stream or record of its own, so there is no package-local relationship for a companion to observe.

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
