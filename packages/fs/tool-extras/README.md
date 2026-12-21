---
description: "Model-facing extras for TraceAgent: read PDF, Office, image, audio and ZIP files as Markdown through markitdown, see or free the process holding a local TCP port, and trace what a program really ran: functions for Node.js and Python, system calls for anything else."
kind: "package-reference"
---

# @eddym06/traceagent-tool-extras

## Summary

Use `tool-extras` when the plain file tools cannot answer. It registers `read_document` for PDF, Word, Excel, PowerPoint, HTML, CSV, JSON, image, audio, and ZIP files through markitdown, `port_status` and `port_free` for a busy local TCP port, and `trace_prepare` plus `trace_report` for a real runtime trace of a program: per function for Node.js and Python, through `strace` for any other program on Linux. Every conversion and inspection runs as a subprocess under the harness, so cancellation and environment scrubbing follow the shell policy.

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

Mount it wherever an agent must read documents the plain `read` tool cannot decode, diagnose a port already in use, or ground a claim about runtime behavior in a trace instead of source reading.

### When to choose it

Choose it for document conversion, port diagnosis, and tracing. Use [tool-fs](../tool-fs/README.md) for the text, image, and edit tools, and the shell tools to run a program normally; `trace_prepare` deliberately returns a command the agent runs itself through its shell tool.

### Minimal configuration

The plugin accepts no configuration; mount it as a tool plugin row:

```yaml
- id: tool-extras
  name: '@eddym06/traceagent-tool-extras'
```

It injects `tools`, `subprocess`, and `fs`. Two external tools are optional at mount time and required at call time: markitdown for `read_document`, and `lsof` (POSIX) or `netstat -ano` (Windows) for the port tools.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Every command runs through `ctx.subprocess.spawn` with a bounded stdout and stderr, a timeout, and `hostBinaryContainment()`, so the harness keeps the process tree and the abort signal.

- `read_document` resolves the path through `ctx.fs.resolve`, runs the markitdown executable the installer placed in the harness home, then a `markitdown` on `PATH`, then `python -m markitdown`. It converts with a 120-second timeout and returns at most `max_chars` characters, `60000` by default.
- `ports` parses `netstat -ano -p tcp` on Windows and `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fpc` elsewhere. Its `tools/pre-execute` listener turns an agent's allowed `action: "free"` call that names ports into an approval question (`Stop the process listening on port <n>`), so a rejected or unavailable approval stops nothing; agent-less calls are not reviewed, and the session's approval policy and permission preset decide whether the question reaches the user. `free` never signals the harness process or its parent, and it reports what it stopped and what it refused.
- `run_tests` detects the framework from the project root (`vitest` or `jest` in `package.json`, then `pytest.ini`, `pyproject.toml`, or `conftest.py`, then `go.mod`, then any `package.json` for `node:test`), picks the package runner from the lock file, and runs the framework's machine-readable mode: `vitest run --reporter=json`, `jest --json`, `python -m pytest -q --tb=short -rf`, `go test -json`, or `node --test --test-reporter=tap`. It returns the counts and one block per failing test (name, file, first twelve lines of the message), at most `max_failures` blocks. Output the parser cannot read, or a non-zero exit with no failing test, adds the last 60 lines of output, so a crash or build error is not reported as a clean run. `timeout_seconds` defaults to 300 and is capped at 1800.
- `trace_prepare` validates the command as `node <script> [args]` or `python <script.py> [args]` and returns an instrumented command whose report lands under `<workspace>/.ta/trace`. `trace_report` reads that report: exit code, failure and stack, the first calls in order for Python, and the most called functions.
- Any other command is traced natively: `trace_prepare` writes `native-runner.sh` and returns `sh <runner> <workspace>/.ta/trace/<id>.strace <program> [args]`, which runs the program under `strace -f -ttt -T -s 256 -e trace=file,process,network,signal` and keeps the program's exit status. `trace_report` reads the log line by line and lists the processes with how each ended, the files opened (and which for writing), failed opens and execs by error, `connect` and `bind` addresses, received signals, and system call counts. `strace` must be installed on the Linux machine that runs the command; the runner exits with 127 and says so when it is missing.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-fs](../tool-fs/README.md) — the plain read, image, write, and edit tools.
- [subprocess](../../subprocess/subprocess/README.md) — the cancellation, bounds, and containment contract every call here uses.
- [Generated tool catalog](../../../docs/tool-catalog.md#eddym06traceagent-tool-extras) — the exact schemas and descriptions the model receives.

## Model Experience

### Tool schemas

#### What the model sees

The model sees the generated [`read_document`, `ports`, `run_tests`, `trace_prepare`, and `trace_report` schemas](../../../docs/tool-catalog.md#eddym06traceagent-tool-extras) with snake_case arguments. The descriptions state the file kinds `read_document` accepts, that `ports` with `action: "free"` asks the user first and never acts on the harness, and that `trace_prepare` returns a command the agent must run itself.

#### Token effect

Fixed schema cost on every request in that tool view; the descriptions are the largest part of it.

#### KV Cache effect

Prefix-stable while the visible tool definitions and their order are unchanged. Registration lifecycle or scoped tool restrictions may invalidate reuse from the first changed schema token.

### Tool results

#### What the model sees

A successful `read_document` returns the converted Markdown, capped with a note when more characters remain. `ports` returns a bounded listener summary or, for named ports, `Port <n>: free.` or the owning processes; `action: "free"` returns what it stopped and what it refused, or the approval denial. `trace_prepare` returns the instrumented command and the id to pass to `trace_report`, and `trace_report` returns the exit code, the failure and stack, the first calls in order (Python), and the most called functions, or, for a native trace, `native run of "<command>" exited with code <n>` (or `was killed by <signal>`) followed by the process, file, failure, network, signal, and system call sections.

#### Token effect

The conversion result is bounded by `max_chars` and by the 8 MB stdout cap; the retained call and result are resent until compaction.

#### KV Cache effect

The result text of an earlier call stays stable in the conversation prefix; new calls append after it.

## Known Limitations and Deferred Work

- `read_document` needs markitdown installed; without it the call fails with the install command instead of converting.
- The port tools depend on platform binaries (`netstat` on Windows, `lsof` elsewhere) and parse their text output, so an unusual localisation or a truncated table can hide an owner.
- Node traces report call counts, not call order, and only functions in the program's own files are traced.
- Native traces need `strace`, so they work only on Linux; they record file, process, network, and signal system calls, not function calls, and paths appear as the program passed them.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No companion is published because the plugin owns no independent runtime observation: its subject is a set of tool definitions whose arguments, caps, and refusals the package's own specs assert directly.

</details>
