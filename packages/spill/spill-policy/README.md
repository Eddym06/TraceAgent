---
description: "The tool-result spill policy: how deployments keep oversized plain-text tool results out of the model's context with a preview and a retrievable spill file."
kind: "package-reference"
---

# @eddym06/traceagent-spill-policy

English | [中文](README.zh.md)

## Summary

Mount this package when oversized plain-text tool results should stay out of model context. Results above `maxInlineBytes` become a bounded head/tail preview with a locator and retrieval guidance, while the full text remains available through the configured spill backend. Terminal output can also have repeated, counting, and redrawn lines folded and be summarized by the model. Spill failures leave the original result visible, and omitting `maxInlineBytes` and every fold setting disables the policy. The same limit bounds durable `run_code` sub-call log copies without changing the value returned to the program.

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

Mount the policy alongside a spill backend to cap how much of a tool's plain-text result the model sees. The cap applies to final results after the tool has run; results the policy leaves alone still pass through unchanged.

### Minimal configuration

Load the policy with a `maxInlineBytes` budget, in UTF-8 bytes, and a spill backend:

```yaml
- name: '@eddym06/traceagent-spill-local'
- name: '@eddym06/traceagent-spill-policy'
  config:
    maxInlineBytes: 50000
```

| Field | Default | Meaning |
|---|---|---|
| `maxInlineBytes` | omitted | Model-facing context cap for a plain-text result, in UTF-8 bytes; omitted leaves sizes uncapped |
| `summarizeAboveBytes` | omitted | Terminal results above this size are summarized; other results only above `maxInlineBytes` |
| `summaryTailBytes` | `2000` | Bytes of the last lines kept verbatim after a summary |
| `failureLinesBytes` | `8000` | Most bytes of failure lines, each with its line number, kept verbatim in a terminal result that is summarized or cut; `0` keeps none |
| `collapseRepeatedLines` | omitted | Shortest run of identical lines folded into one line with `(Nx)` |
| `collapseCounterRuns` | omitted | Shortest run of lines that count up by one, folded into one line with `(first..last)` |
| `collapseSimilarLines` | omitted | Shortest run of lines that differ only in their numbers, folded into one line with `(Nx, varying: name low–high)`; lossy |
| `collapsePathPrefixes` | omitted | Shortest list of paths whose shared directories become `…/` between the first and last path |
| `summaryMaxWords` | `700` | Most words a summary may use; the allowance grows with the square root of the output size, from 100 words |
| `collapseCarriageReturns` | `false` | Keep only the last frame of a line redrawn with carriage returns |
| `terminalTools` | `bash`, `pwsh`, `job_output`, `terminal_send`, `terminal_read` | Tools whose output is folded and summarized early |

The generated [configuration catalog](../../../docs/config-catalog.md#eddym06traceagent-spill-policy) is the exhaustive source for every accepted field. A negative or fractional cap fails plugin load rather than corrupting per-call behavior.

### What the model sees

An oversized plain-text result is replaced by a preview plus a notice inside the same budget, so the whole replacement never exceeds `maxInlineBytes`:

```text
<retained head/tail preview>

(Omitted N bytes. Full formatted result stored at: /…/session-…/…-web_fetch.txt. Use read with offset/limit, or grep this path to search within it.)
```

When the notice alone fills the budget (a tiny cap or a long locator), the preview is empty and only the notice is returned; if even that would exceed the cap, the policy keeps the original inline result — a within-cap replacement is always smaller than the original. The full text stays available in the spill file, and a successful replacement changes only the model-facing copy, never the canonical programmatic result.

### Terminal output

Two more folds run after those. `collapseSimilarLines` folds a run of lines that differ only in their numbers, such as a status line repeating with a changing temperature, into the first line plus `(Nx, varying: temp 84–85)`; it keeps the range of each number that varies but not their order, so it is the one lossy fold and it never touches a line holding a failure word. `collapsePathPrefixes` shortens the directories shared by a list of paths, such as `git status` output, to `…/` on every line between the first and the last, which keep the full path; the shared part is what those two paths have in common, so the list can be written out again exactly. Lines holding a failure word, a URL or `…` are left alone.

For the `terminalTools`, three folds run in this order. A line redrawn with carriage returns keeps only its last frame, as a terminal would show it. A run of at least `collapseCounterRuns` lines that are the same except for one number rising by exactly one becomes one line with `(first..last)` in place of that number, keeping zero padding, so `Cleaning 1/40` through `Cleaning 40/40` reads `Cleaning (1..40)/40`; a line holding a failure word is never part of such a run. A run of at least `collapseRepeatedLines` identical lines becomes one line ending in `(Nx)`, and runs of blank lines become one blank line. The counter and repeat folds lose nothing: the tests write folded output out again and compare it with the original over thousands of generated outputs. A summary is written by the calling agent's model, which receives the output and the call arguments but none of the conversation. The full text is saved first; without a saved copy nothing is summarized or cut. The result keeps every line that reports a failure (a fixed list of English and Spanish words) verbatim, each tagged `Lnnn` with its line in the full output, up to `failureLinesBytes`; when more do not fit, it says how many were left out. It also keeps the locator and the output's last lines, so an `[exit code: N]` marker stays at the end. The summarizer is told the failure lines are attached, so it describes them instead of listing them.

### Which results are affected

The policy shapes only final, accepted, plain-text results. Results at or below the cap, results containing any non-text block, nested composite calls, `read` results, blocked decisions, and accepted value replacements all pass through unchanged. Provider-level truncation that already happened (for example `web-fetch-http.maxBodyChars`) cannot be recovered here — the spill file holds what the tool actually returned.

### Best-effort failure behavior

A failed or empty summary falls back to the inline text under the cap, or to the preview above it. A missing session owner, a missing `ctx.spillStore` backend, or a `saveText` rejection logs a warning and returns the original result. A spill failure never turns a successful call into an error and never hides the inline result.

### The durable log copy

The same cap also bounds the session-log copy of each `run_code` sub-call result: the program still receives the complete value, only the log's copy is replaced with the preview and locator. Oversized `read` sub-call results are bounded here too, since a log copy is not model context.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the policy; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The policy is deliberately narrow: it only decides **when** to spill and composes the notice. It registers no service, owns no storage, and owns no preview mechanics — `TextRetainer` from `ta-output-retention` builds the head/tail preview. Two invariants shape the code: the model-facing replacement never exceeds `maxInlineBytes` (the notice's byte cost is reserved out of the budget first), and a spill failure never changes the tool call's outcome.

### The two arms

A `tools/post-execute` waterfall listener (registered with `prepend`, delegating via `next()`) bounds the model-facing result; a `tools/ptc-dispatch-log` listener bounds the durable log copy of each `run_code` sub-call. Both share one replacement helper so the two projections are byte-identical. The post-execute arm skips `read` to avoid a read → spill → read loop; the dispatch-log arm bounds `read` sub-calls because a log copy is not model context.

<a id="shared-notice-ownership"></a>
### Shared notice ownership

The browser-safe `@eddym06/traceagent-spill-policy/notice` entry owns both `formatSpillNotice(omitted, ref)`, used by the producer, and `hasSpillNotice(text)`, used by presentation consumers. Formatting and recognition share the notice delimiters; omission validation uses the existing `describeOmitted` formatter rather than a second copy of its prose. Recognition accepts a complete final notice after a preview or by itself and preserves the persisted notice spelling. It reads recorded text without rewriting it.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` validation, the two waterfall listeners, the shared replacement helper |
| [`src/collapse.ts`](src/collapse.ts) | Folding of repeated, counting, and redrawn lines |
| [`src/failures.ts`](src/failures.ts) | The failure lines kept verbatim beside a summary |
| [`src/summarize.ts`](src/summarize.ts) | The model-written summary of an oversized result |
| [`src/notice.ts`](src/notice.ts) | Browser-safe notice formatting and recognition, published as `./notice` |
| [`src/types.ts`](src/types.ts) | `SpillPolicyExec`: the minimal structural view of a tool execution the policy reads for the owning session id |
| — | No runtime invariant companion is published; this package exposes no independent event sequence or mutable data relation beyond contracts enforced at its owning seam. |

### Failure modes

Best-effort degradation applies to both arms: no session owner, no backend, a save rejection, or no within-cap replacement logs a warning and keeps the original content. Load-time validation rejects a negative or fractional `maxInlineBytes` so a bad config fails the deployment, not every oversized call.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough.

- [Spill storage service](../spill/README.md) — the `saveText` contract behind the policy's replacement.
- [ta-spill-local](../spill-local/README.md) — the local backend that stores the spilled text.
- [ta-output-retention](../../util/output-retention/README.md) — the preview mechanics (`TextRetainer`) the policy composes.
- [Tool output spill decision](../../../.agents/notes/implemented/architecture/2026-07-08-tool-output-spill-files.md) — the capability boundary and design rationale.

-----

<a id="model-experience"></a>
## Model Experience

### Repeated-line guidance

#### What the model sees

When folding is enabled and a terminal tool is visible: `TraceAgent shortens repetitive terminal output; the program did not print these marks, so do not search files for them or copy them into code.`, followed by one sentence for each enabled fold: `A line ending in (Nx) is that line printed N times in a row: "Save checkpoint (4x)" is four identical lines.`, `A line holding (a..b) is the same line printed once for each number from a to b: "Cleaning (1..40)/40" is "Cleaning 1/40" through "Cleaning 40/40".`, and `A progress line that was redrawn in place shows only its last state.`

#### Token effect

One short fixed paragraph in the system prompt.

#### KV Cache effect

Prefix-stable while the configuration and tool visibility are unchanged.

### Summarized result

#### What the model sees

`[AI summary of <bytes> bytes of output; full text: <locator>]`, the summary, the failure lines with their line numbers, `Full output stored at: <locator>. <retrievalHint>`, and the last lines verbatim.

#### Token effect

The summary asks for 100 to `summaryMaxWords` words depending on the output size (about 150 words at 20 KB, 340 at 100 KB), with a token limit of 2.5 per word plus 100, plus `summaryTailBytes` and `failureLinesBytes`; writing it costs one extra model request with up to 400,000 bytes of input.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Oversized plain-text result

#### What the model sees

Results at or below `maxInlineBytes`, nested results, `read` results, blocked decisions, and results containing non-text blocks are unchanged. An oversized plain-text model-facing result becomes a bounded head/tail preview followed by `(Omitted <bytes> bytes. Full formatted result stored at: <locator>. <retrievalHint>)`; a storage or ownership failure leaves the original result visible.

#### Token effect

A successful replacement is at most `maxInlineBytes` UTF-8 bytes and remains in history until compaction; the full spill text is not resent to the model.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the policy cannot help. They are current package constraints.

- **Text recognition cannot authenticate output** — a tool can print the same notice text; `hasSpillNotice` identifies a text convention, not proof that the policy saved a result.
- **Only final plain-text results are spillable** — mixed-content results, blocked feedback, and `read` pass through; provider truncation or tool-owned retention that happened earlier cannot be recovered here. A tool that cuts its own source saves it first through `ctx.spillStore`, as `web_fetch` does for the page text its provider or its conversion cap cut.
- **A notice that cannot fit disables replacement for that call** — a tiny cap or long locator leaves the oversized original inline after the backend has already saved an unreferenced spill.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open directions. It is explicitly non-authoritative.

#### Future: per-tool configuration

Per-tool opt-out or per-tool policy declarations remain deferred; the built-in `read` skip covers the known loop, and a second real tool need would justify configuration.

#### Future: earlier spill

The policy only sees final formatted text, so content already capped by a provider or held only as runtime artifacts stays out of reach. `web_fetch` now saves the page text its provider cut through `ctx.spillStore` (the web seam's `retainedBody`). Bash and pwsh streams still point at the subprocess runtime's own spill file, which is not owned by the session's spill backend; moving them would need a read of that file in the runtime's execution world.

</details>
