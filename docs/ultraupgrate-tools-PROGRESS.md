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
- After a new tool package: `pnpm install --prefer-offline` (`--offline` misses metadata in a fresh clone), then `npx tsx scripts/gen-tsconfig-paths.ts`, `gen-tool-catalog.ts` (add the package to `TOOL_PACKAGES`), `gen-config-catalog.ts`, `gen-cordis-catalog.ts`, `gen-module-graph.ts`; add the tool name to `packages/core/tools/tests/gen-tool-catalog.spec.ts`; add a row to the four `packages/preset/agent-presets/presets/*/agent.cordis.yml` files and to `packages/bundle/base/cordis.patch.yml` and the base and `python/sdk-runtime` package.json files; disable that bundle row in `packages/bundle/web-app/cordis.patch.yml` (`verify-cordis-config` wants each row in one plane); classify the tool in `packages/session/session-checkpoint-policy/src/untracked-tools.ts`; mention it in `packages/preset/agent-presets/src/persona.ts` behind `has('<tool>')`.
- Gates: `pnpm -s run test:docs` and `pnpm -s run check:ci:static` (the package README needs a "**Runtime invariant:** No companion is published." sentence with its reason, and every export needs JSDoc with `@param` and `@returns`; run `pnpm run gen-doc-graphs` and `gen-config-catalog` after changes). Model-visible changes need refreshed snapshots (`TA_SNAPSHOT=refresh npx vitest run --config vitest.snapshot.config.ts`, after `pnpm run build:lib:host`). Locally (not on CI) seven acp scenarios print one extra `config_option_update` line (cancel, cancel-tool-calls, escalation-approved, escalation-rejected, fs-escalation-approved, handshake, image-compaction): never commit that line. A new model-facing tool also needs a disabled row in `snapshots/sdk/persistent-tools/cordis.yml`, and the tool schemas it adds can push `snapshots/acp/image-compaction/cordis.snapshot.yml`'s `contextWindow` out of its working range (see the comment there). The SDK snapshots need `pnpm run build:lib:client` as well as the host build.
- Known test failures that come from this container, not the code: browser specs (no Chromium) and specs that need non-root or Windows. The workspace-git failures that came from a `GIT_CONFIG_COUNT` in the environment were a real bug in the environment filter, fixed on main by #31 (`b92b2c7`) and merged into this branch. The session-checkpoint-policy integration specs need the native addon: run `pnpm run build:native-system` once (it needs `cargo`); with it they pass.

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
| 8 | `scout` (`packages/fs/tool-scout`): a map of the workspace in one call, kept for the session (`refresh: true`, `path` for one folder) | `08d41c0` |
| 9 | `api_lookup` (`packages/fs/tool-api-lookup`): the installed version and exported signatures of a Node or Python package (`symbol` for one export in full, `filter`, `path` for a monorepo package) | `730317f` |
| 10 | `trace_resolve` (`packages/fs/tool-trace-resolve`): a stack trace from Node, a browser, Python, or a test runner mapped through source maps to the original file, line, and column, with the code around each frame; library frames hidden unless `all: true` | `81a3c3d` |
| 11 | `data_peek` (`packages/fs/tool-data-peek`): the structure of a JSON, JSON Lines, YAML, CSV/TSV, or SQLite file (keys and types with how often each appears, column types, tables and row counts) and a few sample rows; `at` for a key path or a table; JSON Lines and CSV streamed, SQLite read page by page by the package's own reader | `515d35e` |
| 12 | `bisect` (`packages/shell/tool-bisect`): `git bisect run` with a failing command in a detached worktree of its own; checks both ends first, then returns the first bad commit with its message, author, files, diff, and the command's output, or the candidates when skips leave several; one nested shell call, asked about once by the permission presets | `4cdd565` |
| 13 | `ci_doctor` (`packages/shell/tool-ci-doctor`): the newest commit's failed GitHub Actions runs of a branch, PR, or run read with `gh`; only the failed jobs' errors, each with its test, file, and line, marked new, already failing on the default branch, also failing on other branches, or likely flaky; nested shell calls, asked about once by the permission presets | `885bd9c` |
| 14 | `probe` (`packages/shell/tool-probe`): a Node (also TypeScript) and a Python process kept per session, so declarations, imports, and loaded data stay between calls, with the last expression's value; started under the session's access mode through the sandbox and closed at session end, after `idleMs`, on a timeout, on `reset`, or when the mode changes; C, C++, Go, Rust, and Java built in a temporary folder and run once through one nested shell call; asked about once by the permission presets | `08c67e0` |
| 15 | `perf_profile` (`packages/shell/tool-perf-profile`): a command run as written through one nested shell call with the Node.js CPU profiler (`NODE_OPTIONS=--cpu-prof`) or Python `cProfile` (a start-up file on `PYTHONPATH`) on for every process of that runtime it starts; the profiles summed in the same call into the top functions by self or total time, with file, line, and Python call counts, and an optional name or file filter; asked about once by the permission presets | `5802283` |
| 16 | `codemod` (`packages/fs/tool-codemod`): a list of ast-grep rewrites and JavaScript regex replacements run in order over the files ripgrep lists under some paths and globs (git-ignored files left out), regex steps in a worker thread with a time limit; a call without `apply` writes nothing and returns the diff with a preview id hashed from the arguments and every changed file, and a call that passes that id back writes every file in one execution-safety transaction after edit validation, or returns a new preview when anything changed; `verify-before-finish` and `edit-diagnostics` treat a preview as no edit, and stepwise autonomy asks before each call | `53cc089` |
| 17 | `migrate_check` (`packages/fs/tool-migrate-check`): after a dependency upgrade, the notes of the changelog shipped with the installed copy (a `CHANGELOG`-style file in the package, or a Python distribution's `.dist-info` folder, module folder, or `METADATA`) after the old version up to the installed one; notes that say something breaks, is removed, renamed, or deprecated listed first, and the lines of the code files that import the package that use the names those notes mention; the package found with `api_lookup`'s lookup; read-only | `65db98b` |
| 18 | `test_impact` (`packages/shell/tool-test-impact`): the files changed in the working tree (or since `base`, or as given) from one nested git call, the test files that reach them through relative imports, the workspace's own packages, or Python modules, each with its shortest import chain, and only those test files run with the project's runner (vitest, jest, mocha, `node --test`, or pytest) through the shell tool; a changed manifest, lockfile, or test configuration named as one any test can depend on | `4160193` |
| 19 | `snapshot_review` (`packages/fs/tool-snapshot-review`): each `-actual` or `-received` image beside its `-expected`, `-reference`, or `-baseline` image (or the `pairs` given) compared pixel by pixel within a color threshold, the changed pixels grouped into regions with their size, place, and colors before and after, and the snapshots split into the changes named in `expected`, odd changes, noise-only specks, unchanged ones, and those that could not be read; read-only, images decoded with `sharp` | `5ce8d63` |
| 20 | `env_doctor` (`packages/shell/tool-env-doctor`): one read-only script through the `pwsh` tool (or `bash`) that reports the system and shell, each common tool's version and every copy of it on PATH, the shells, PATH entries that are missing, repeated, quoted, or empty, PowerShell's execution policy, git's line ending settings with the files committed as CRLF, mixed, or checked out against `.gitattributes`, and on Windows `LongPathsEnabled`, `core.longpaths`, and the longest tracked path against the 260 limit; it names fixes and changes nothing | `81b1766` |

Also brought in from PR #30 (to be closed in favor of this branch): the shared diff writer `@eddym06/traceagent-util-unified-patch` and a bounded diff in the `multi_file_edit` and `ast_replace` previews. `patch` now prints its diff with the same writer, so the edit tools share one diff format.

Also asked by Eddy on 2026-12-17, in this PR: a video viewer in the Sidebar document preview (`.mp4`, `.m4v`, `.webm`, `.ogv`, `.mov`, played with the browser's own controls, like images), and MCP and Skills token-count modules in Context > Overview. The video viewer is done in `7510080`. The MCP token block already existed; the Skills block is done in the commit that adds this sentence: `skillManager.listSkills` now reports each skill's `catalogTokens`, the estimated cost of its line in the model's skill catalog.

`pnpm run build:lib:host` passes with 4 and 5. Open item for 4 to 20: refresh the snapshots after the build. A refresh was started and stopped when Eddy asked to stop on 2026-12-17; nothing from it was committed, so run it again from the start. Phase 2 of `patch` (an AST operation, format and fix-imports through LSP, a run-tests option) is deferred and goes in the PR text.

## In progress

- The PR description, then the final review and the merge, started 2026-12-17. The snapshot refresh is done: session and sdk sidecars, the persistent-tools disables and the image-compaction window.

## Pending, in this order

Each line is the design Eddy approved. None is left: tools 4 to 20 are done.

Not approved, do not build: a token budget, embeddings, preflight, project-notes, ui-peek (the browser tools cover it), flaky-check, coverage-gap, secret-guard, http-call, dep-doctor, doc-lookup, and background processes.

## At the end

Open a draft PR from `ultraupgrate-tools` (check the PR template; Before and After; the decisions above; the env-only failures), subscribe to its activity. Eddy authorized a direct merge to main in a PR #29 comment on 2026-12-17: after a full review, merge only when tests, gates and CI pass (apart from failures that also happen on main); otherwise fix what fails, and if it still cannot pass, do not merge. Then report to Eddy in Spanish with ideas for more tools.
