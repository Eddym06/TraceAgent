# Agent Note: Native process traces through `strace`

Status: implemented

## Problem

`PLAN.md` (Fase 4) left a native process tracer deferred: `trace_prepare` refused every program that was not `node` or `python`, so an agent debugging a compiled binary, a shell script, or a build tool could only guess from the source which files it read, which programs it started, and where it connected.

## Decision

- `packages/fs/tool-extras/src/native-trace.ts` adds `NATIVE_RUNNER`, a POSIX shell runner that creates `<workspace>/.ta/trace` (with a `.gitignore`), checks that `strace` exists, and execs `strace -f -ttt -T -s 256 -e trace=file,process,network,signal -o <id>.strace -- <program> [args]`. Exec keeps the program's own exit status.
- `prepareTrace` sends any program other than `node` or `python` to that runner, written to the harness trace directory like the other runners. The model still runs the command through its own shell tool, so the sandbox and approvals apply.
- `trace_report` reads `<id>.json` when the runner wrote one, otherwise `<id>.strace`, streaming the log line by line. `parseStrace` joins `<unfinished ...>` and `<... resumed>` halves per pid and aggregates processes (program, argv, exit or killing signal), successful opens (and whether any asked for write access), failed opens and execs by error, `connect` and `bind` addresses (IPv4, IPv6, Unix and abstract sockets), received signals, and system call counts. The rendered text escapes control characters so one entry stays on one line.
- The `trace_prepare` and `trace_report` descriptions name the native mode and its Linux-only `strace` requirement.

## Alternatives considered

**`ltrace` for library calls.** Rejected: it is unmaintained on many distributions and slows programs by orders of magnitude; system calls already show files, processes, and network.

**A full system-call trace.** Rejected: memory, timing, and I/O calls multiply the log many times over without changing what an agent decides; the four traced classes answer "what did it touch".

**`dtruss` on macOS and ETW on Windows.** Deferred: both need administrator rights, which the shell tool's sandbox does not grant.

## Consequences

An agent can trace any Linux program the same way it traces Node and Python: one prepared command, one report. Without `strace` the runner exits with 127 and says what to install. Unit coverage: `packages/fs/tool-extras/tests/native-trace.spec.ts` (fixture log plus a real `strace` run when the tool is installed), `trace.spec.ts`, and `extras.spec.ts`.
