---
description: "Progress tracker for the ultraupgrate-tools branch: which agent tool upgrades are done, which are in progress, and the agreed design of each pending tool, so another agent can continue the work."
kind: "guide"
---

# ultraupgrate-tools progress

This page tracks the tool upgrade package Eddy approved on 2026-12-17. Update it in the same commit that finishes a tool: move the tool to **Done** with its commit, so no other agent repeats it. Work happens on the branch `ultraupgrate-tools`; the result is a draft PR that is never merged without Eddy's word.

## Rules for whoever continues

- Mark a tool **In progress** here (commit and push) before you start it, and **Done** with the commit hash when it lands.
- Every new or improved tool registers a system prompt section and a tool description, so the agent knows how to use it.
- Repo rules from `AGENTS.md` apply: 100% per-file coverage on `packages/*/*/src`, an Agent Note section for non-trivial work (the shared note is `.agents/notes/implemented/feature/2026-12-17-faster-surer-agent-tools.md`), no Chinese, no hand edits of `THIRD_PARTY_NOTICES.md`, `lib/` or `dist/`, no hardcoded tunables (use `Config` fields).
- Another thread pushes browser tool work to this same branch: fetch and rebase before every push.
- After a new tool package: `pnpm install --offline`, then `npx tsx scripts/gen-tsconfig-paths.ts`, `gen-tool-catalog.ts` (add the package to `TOOL_PACKAGES`), `gen-config-catalog.ts`, `gen-cordis-catalog.ts`, `gen-module-graph.ts`; add the tool name to `packages/core/tools/tests/gen-tool-catalog.spec.ts`; add a row to the four `packages/preset/agent-presets/presets/*/agent.cordis.yml` files and to `packages/bundle/base/cordis.patch.yml` and the base and `python/sdk-runtime` package.json files; classify the tool in `packages/session/session-checkpoint-policy/src/untracked-tools.ts`; mention it in `packages/preset/agent-presets/src/persona.ts` behind `has('<tool>')`.
- Gates: `pnpm -s run verify-package-readme-model-experience` (and the other `verify-*` doc gates). Model-visible changes need refreshed snapshots (`TA_SNAPSHOT=refresh npx vitest run --config vitest.snapshot.config.ts`, after `pnpm run build:lib:host`). Seven acp scenarios fail before any of this work (cancel, cancel-tool-calls, escalation-approved, escalation-rejected, fs-escalation-approved, handshake, image-compaction): never commit refresh changes to them.
- Known test failures that come from this container, not the code: browser specs (no Chromium), workspace-git (the `GIT_CONFIG_*` variables), and specs that need non-root or Windows.

## Done

| # | Tool | Commit |
|---|---|---|
| 1 | Diagnostics after each edit | `eaf06f1` |
| 2 | LSP rename and workspace symbol search | `fa43437` |
| 3 | Read cache ("unchanged since your last read") and read by symbol | `bef9303` |
| 4 | `patch` edit tool: many edits in one atomic call; the five old edit tools stay as they are (decision explained in the Agent Note and the PR) | `bbf2cc4`, `3e19d64`, `e29f0a8` |
| 5 | river-terminal as `run_chain` (`packages/shell/tool-run-chain`), with one ask per chain in the permission presets | `35f5637`, `a733aaa` |
| 6 | `web_fetch` returns the main content (`full: true` for the whole page) and caches per session (`fetchCacheTtlMs`, `refresh: true`) | `c6f599d` |
| 7 | Subagents share the read file texts per session tree (`readSharedCacheBytes`); the "unchanged" memory stays per session | `e4037ef` |

`pnpm run build:lib:host` passes with 4 and 5. Open item for 4, 5, 6 and 8: refresh the snapshots after the build. A refresh was started and stopped when Eddy asked to stop on 2026-12-17; nothing from it was committed, so run it again from the start. Phase 2 of `patch` (an AST operation, format and fix-imports through LSP, a run-tests option) is deferred and goes in the PR text.

## In progress

| # | Tool | State |
|---|---|---|
| 8 | scout | Work in progress, stopped on 2026-12-17 when Eddy asked to stop. See below. |

Where scout stands (commit "wip(fs): scout"):

- Written: `packages/fs/tool-scout` (`src/walk.ts`, `src/map.ts`, `src/index.ts`, `tests/scout.spec.ts`, `package.json`, `tsconfig.json`), the `TOOL_SCOUT: 1090` section order in `packages/core/system-prompt/src/index.ts`, the `tsconfig.host.json` reference, and `pnpm-lock.yaml` after `pnpm install --offline`.
- Tests: 8 of 9 pass. The failing one expects `Map of packages:` but the header shows the absolute path, because `label` in `src/index.ts` uses `target.displayPath`. Fix: build the label from the `path` argument (for example `Map of ${args.path}`).
- Not done yet: 100% coverage check, oxlint, README.md with Model Experience, the generators (`scripts/gen-*.ts`), `TOOL_PACKAGES` and `gen-tool-catalog.spec`, the four preset yml files, bundle `cordis.patch.yml` and `package.json` files, the untracked-tools classification, persona `has('scout')`, the Agent Note section, and the snapshots.

## Pending, in this order

Each line is the design Eddy approved.

8. **scout.** A compact map of the repo (folders, packages, entry points, scripts, languages) on the first call, cached for the session.
9. **api-lookup.** The installed version of a dependency and its exported types or signatures, read from `node_modules` (or the language's equivalent), so the agent does not guess an API from memory.
10. **trace-resolve.** A stack trace mapped through source maps back to the source, with the code around each frame.
11. **data-peek.** The structure of a big JSON, YAML, CSV, or SQLite file: keys and types, row counts, and a few sample rows, without loading it whole into the context.
12. **bisect.** `git bisect` in a separate worktree with a failing command; returns the first bad commit, its message, author, and diff.
13. **ci-doctor.** Only the failed CI jobs' logs, cleaned; each error with its test, file, and line; each one compared with main as new, already on main, or likely flaky.
14. **probe.** Persistent Node/TS and Python processes per session to try code quickly, under the shell's access mode; closed at session end, after inactivity, or on reset. Compiled languages compile a temporary file.
15. **perf-profile.** Runs a command under a profiler and returns a short table of the most expensive functions.
16. **codemod.** A code transformation shown as a preview first, then applied all or nothing.
17. **migrate-check.** Reads a dependency's changelog between two versions and lists the places in the code that use changed or removed APIs.
18. **test-impact.** Runs only the tests that depend on the changed files.
19. **snapshot-review.** Visual snapshot diffs split into expected changes and odd ones.
20. **env-doctor.** An environment check focused on Windows (tool versions, PATH, shells, line endings, long paths).

Not approved, do not build: a token budget, embeddings, preflight, project-notes, ui-peek (the browser tools cover it), flaky-check, coverage-gap, secret-guard, http-call, dep-doctor, doc-lookup, and background processes.

## At the end

Open a draft PR from `ultraupgrate-tools` (check the PR template; Before and After; the decisions above; the env-only failures), subscribe to its activity, and never merge it. Then report to Eddy in Spanish with ideas for more tools.
