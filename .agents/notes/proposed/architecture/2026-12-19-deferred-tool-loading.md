# Agent Note: Deferred tool loading in `ctx.tools`

Status: proposed

## Problem

`packages/bundle/base/cordis.patch.yml` mounts 32 `tool-*` plugins unconditionally, so every model turn pays the fixed token cost of every tool description and JSON Schema even when the task uses only file editing and shell commands. Measuring description strings across `packages/*/tool-*/src` (excluding `packages/extensions/tool-cordis/src/api-catalog.ts`, which is internal query data rather than a model-facing schema) shows roughly 10,748 description tokens in total: `tool-browser` accounts for ~2,060 tokens across 21 registrations (19.2%), the 14 tool packages added in PR #29 (`tool-run-chain`, `tool-scout`, `tool-api-lookup`, `tool-trace-resolve`, `tool-data-peek`, `tool-bisect`, `tool-ci-doctor`, `tool-probe`, `tool-perf-profile`, `tool-codemod`, `tool-migrate-check`, `tool-test-impact`, `tool-snapshot-review`, `tool-env-doctor`) account for ~2,001 tokens (18.6%), and the remaining core packages account for ~6,687 tokens (62.2%).

Each tool added in PR #29 is individually compact (54 to 294 description tokens, ~143 average), so trimming prose alone does not recover most of the overhead. Moving executable tools into skills is also the wrong seam: skills deliver instructions and context in Markdown, whereas typed invocation, permission checks, and presentation require registered `ToolDefinition` entries in `ToolRegistry`.

## Proposal

Keep every plugin mounted in the Host and reuse `ToolRegistry`'s scoped visibility layers (`packages/core/tools/src/index.ts`) to defer selected tools from initial model requests until the agent activates them:

1. Add an optional non-model-visible `deferred?: true` marker (or a separate `defer(names)` restriction configured in `cordis.yml`) so deferred tools stay registered in `ToolRegistry` but are omitted from `schemas(scope)` and rejected by `resolveExecution()` until activated for that agent scope.
2. Ship one small loader tool (for example `enable_tools`) carrying a compact index of deferred tool names and one-line summaries. Calling it enables the requested names for the current session scope only.
3. Preserve `Model-visible ⟺ logged` by appending an ignorable session event (for example `tool.enabled`) when a tool is activated, and replaying those events on resume so reconstructed requests match what the model actually saw.
4. Preserve prompt-cache stability by keeping the core tool list in a fixed prefix and appending activated deferred tools after it for the rest of the session.
5. Keep skills strictly for workflow guidance (when and in what order to activate and call groups of tools such as CI diagnosis or migrations).

## Rollout

Wait until PR #35 stabilizes `node 24 / snapshots and artifacts` before changing `packages/bundle/base/cordis.patch.yml`. Then implement the `ctx.tools` deferral mechanism and its session event in one focused PR (updating both TypeScript and Python SDK expected outputs and recorded-session snapshots together), defer the 14 PR #29 specialized tools first (~2,000 description tokens saved per turn), and evaluate deferring or consolidating the less-frequently-used `tool-browser` actions (~2,060 tokens across 21 tools) next.

## Acceptance criteria

- Deferred tools remain registered in `ToolRegistry` but are omitted from `schemas(scope)` and rejected by `resolveExecution()` until activated for that session scope.
- Calling `enable_tools` emits an ignorable session event (for example `tool.enabled`), and replaying the session log restores the exact active tool set so `Model-visible ⟺ logged` holds.
- Core tool schemas stay in a fixed prefix across turns; newly activated deferred tools are appended after it without reordering the core list.
- Measured fixed description token count in the default `base` preset drops by ~1,900+ tokens per turn once the 14 PR #29 specialized tools are deferred.
- TypeScript and Python SDK expected outputs and recorded-session snapshots are updated in the same PR.

## Risks

- **Extra round-trip on first use:** the model spends one additional turn activating a deferred tool before calling it; mitigating this requires clear one-line summaries in `enable_tools`.
- **Snapshot and SDK churn:** changing `packages/bundle/base/cordis.patch.yml` and `SessionEventMap` affects session snapshots and both SDKs, so landing after PR #35 prevents unnecessary merge conflicts.
- **Hidden tool confusion:** if a model hallucinates a deferred tool name without calling `enable_tools`, `resolveExecution()` rejects it as unknown unless the error message points the model to activate it first.

## Alternatives considered

- **Move executable tools into skills:** rejected because skills deliver Markdown instructions and context, whereas typed tool calls, permission checks, and UI presentation require registered `ToolDefinition` entries in `ToolRegistry`.
- **Trim prose descriptions only:** rejected as the primary fix because the 14 PR #29 tools are already compact (54 to 294 description tokens each, ~143 average), so copy editing alone recovers only a small fraction of the fixed overhead.
- **Split specialized tools into optional `cordis.yml` presets only:** rejected as the sole solution because users in the default preset would lose access to those tools unless they manually switch modes.
- **Keep the whole tool list loaded for cache reuse:** the [faithful trace note](../../implemented/bug-fix/2026-12-15-faithful-trace-and-agent-feedback.md) rejected on-demand loading because changing the tool list mid-session discards the cached request prefix. This note supersedes that rejection: the core tools keep a fixed order and an activated tool is appended after them, so the prefix stays reusable while the deferred tools stay out of every turn that does not need them.
