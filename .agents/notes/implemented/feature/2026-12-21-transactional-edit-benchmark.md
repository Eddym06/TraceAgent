# Agent Note: Transactional multi-file edit benchmark

Status: implemented

## Problem

The existing benchmarks (`session-open`, `agent-continuation`, `conversation-fold`, `active-stream-reconnect`, `long-session-browser`, `workspace-checkpoint`) measure session mechanics and checkpoint capture. No gate measured what the transactional multi-file edit (`multi_file_edit`) costs in model context, how long an applied edit takes, or whether a failed edit restores every file it had already written. PLAN.md deferred that measurement until it had a harness of its own.

## Decision

`benchmarks/transactional-edit` runs a built worker in fresh processes, three per size, for an edit over 16 and over 64 files. The worker mounts `SystemPrompt`, `ToolRuntime`, `LocalFileSystem`, `LocalSubprocessRuntime`, `ExecutionSafety`, `EditValidation` and `MultiFileEdit` from built `lib/` (`assertBuiltBenchmarkRuntime` refuses source modules) and invokes the tool through the tool runtime, so validation and execution safety run as they do in a session.

**Workload.** Each file is `src/module<i>.ts` with 120 lines and one marker line. One call previews the edit (`preview: true`), one applies it (marker v0 → v1), and five calls fail on purpose: every edit is valid except the last, whose `old_string` is absent. After each failing call the worker compares every file with the v1 content byte for byte.

**Measured values.**
- Context cost: bytes of the preview result and of the applied result, the text the model receives.
- Latency: wall time of the preview call, of the apply call and of each failing call (rollback), measured around the tool invocation.
- Rollback rate: files byte-equal to v1 after a failed call, divided by files in the edit.
- Memory: peak RSS of the worker, reported and not budgeted.

**Gate.** The test fails when the restore rate is below 1, when applied-edit time grows by more than 6 for 4 times the files (linear is 4), when the preview result grows by more than 2 (the diff preview is capped), when the applied result grows by more than 5 (it lists every file), or when the large-edit median exceeds `ciTimeBudget` of 150 ms (apply) or 200 ms (rollback).

**Calibration.** Measured on a Linux x64 container, not on the arm64 reference machine: 16 files applied in 43–54 ms and rolled back in 60–82 ms; 64 files applied in 144–190 ms and rolled back in 243–251 ms; preview 6 417 → 9 794 bytes; applied result 1 076 → 4 196 bytes; growth of apply time 3.35–3.49; every one of 315 rolled-back files restored. The absolute expectations are set near these medians and `ciTimeBudget` adds the CI margin.

## Known exclusions

- Result byte counts include absolute temporary paths, so their absolute values vary with the temporary directory; the gate enforces ratios, which do not.
- One file size and one edit per file. Large files, many edits per file, and binary or non-UTF-8 files are not covered.
- The worker times the tool invocation end to end; it does not separate validation, writes and rollback restoration.
- No model is involved: context cost is the size of the tool result, not tokens of a real request.
- Other capabilities named in PLAN.md (web fetch spill, LSP code actions, traces) have no throughput gate; their tests cover behavior.

## Consequences

A regression that makes a failed multi-file edit leave a file half-written, makes the edit superlinear in the number of files, or stops capping the preview diff fails `ci-bench` without depending on absolute machine speed beyond the CI margin.

## Alternatives considered

**Extending `workspace-checkpoint`.** Rejected: that gate times checkpoint capture at turn start, a different user path; benchmarks/AGENTS.md keeps one directory per path.

**Counting tokens with a tokenizer.** Rejected for now: the tool result bytes are deterministic and need no model-specific dependency; tokens are proportional for this ASCII workload.
