# Agent Note: purge DSH naming open work

Status: proposed

## Problem

Branch `refactor/purge-dsh-naming` is meant to remove the `dsh` and "DeepSeek Harness" names from TraceAgent and keep old names readable through aliases. The branch is not ready to merge. This note records what was verified, why the snapshot failures happen, which gates fail on the branch and on `main`, and what remains. It does not record a completed rename.

## Findings

### Work saved and cleaned up

- The uncommitted tree was committed by area with WIP messages. A commit mislabeled `runtime` was undone with a soft reset (local, unpublished) and recommitted by group.
- The 186 archived Agent Notes under `.agents/notes/implemented/**` were restored to base `9ce4687` file by file. The only new file there is `2026-12-01-traceagent-naming-convergence.md`.
- Historical fixtures were restored to their base paths. Two snapshot directories had been renamed from `subagent-dsh-sdk-*` to `subagent-sdk-*`, which moved committed `session*.jsonl` fixtures.
- Frozen files restored to base: `vendor/README.md` and `THIRD_PARTY_NOTICES.md`.

### Exception to the frozen-file rule (owner decision 1)

The package `packages/subagent/subagent-dsh-sdk/` was renamed to `packages/subagent/subagent-sdk/`. Its two frozen translations, `README.zh.md` and `README.i18n.yaml`, moved with it using `git mv`, with content unchanged. This is the only exception to the frozen-file rule for path moves. The old directory was removed. It had no `package.json`, and while it existed the `packages/*/*` workspace glob in `tsdown.config.ts` resolved the root configuration for it, so typecheck, lint and build failed on the branch (`Cannot find entry lib/types/{index,invariant,startup}.js`). With the directory removed, those gates pass.

### Snapshot failures on Windows

`main` (worktree at `9ce4687`) and the branch give the same snapshot failures, so they predate the branch. Counts for `pnpm run test:snapshot`:

| Run | Passed | Failed | Skipped |
|---|---|---|---|
| Before (branch, first run) | 25 | 98 | 10 |
| After posix marks and path fixes | 25 | 19 | 89 |

Causes:

- **Bash is disabled on win32.** `packages/bundle/base/cordis.patch.yml` sets `disabled: !!js process.platform === 'win32'` on `tool-bash` and `bash-sandbox`. Headless and SDK scenarios expect the `bash` tool in the request schema, so their fixtures cannot match on Windows. Owner decision 2: these scenarios are marked `platform: posix` in their `snapshot.yml` (61 headless, 18 SDK). Fixtures were not edited, and the disabled gate was not changed. The SDK harness now honors `platform: posix` the same way the headless harness does.
- **SDK `cannot create effect on inactive context` (root cause found).** `hydrateReplayFixtures` in `snapshots/sdk/sdk.snapshot.ts` replaced `{{cwd}}` in JSONL fixtures with a raw Windows path. Backslashes produced invalid JSON (`Bad escaped character in JSON at position 87`). The `llm-replay` plugin then failed to load, the plugin tree failed, and later effects reported `inactive context`. Reproduced with one scenario (`-t text-turn`) and a temporary stderr diagnostic in `packages/sdk/client/src/client.ts`, which was reverted. Fixed by JSON-escaping the path in `.jsonl` fixtures only. After the fix the scenario gets past plugin load and fails on the bash schema, which is the group above.
- **Mock ACP server path with a doubled drive prefix.** `snapshots/session/subagent-acp-diagnostic/cordis.yml` and `cordis.snapshot.yml` built the path with `new URL(...).pathname`, which yields `/C:/...`; the loader then joined it with the drive letter (`C:\C:\...`). Fixed with `.replace(new RegExp('^/(?=[A-Za-z]:)'), '')` on the same expression, which leaves POSIX paths unchanged.
- **Remaining 19 failures, by group:**
  - Windows cwd not tokenized in system-prompt sections or session logs (for example `sandbox:policy` with `C:\\Users\\...`): `web-fetch`, `web-search-endpoint-guidance`, `skill-load`, `session-reference-spill`, `session-sandbox-root`, `ptc-workspace-context`. Not fixed: `testing.md` says to fix fixtures, not normalizers.
  - pwsh on Windows: `pwsh-tool-turn`, `persistent-pwsh-tool-turn`. Not investigated further.
  - `read-image-attachment-path` exits 1; `hook-cc-promptsubmit-block`, `hook-codex-*` and `subagent-acp-diagnostic` diverge in request header or stdout. Not investigated further.
  - ACP: `escalation-approved`, `escalation-rejected` (`UNKNOWN_TOOL`), `fs-escalation-approved` (session log mismatch), `image-compaction` (llm-replay script exhausted). Not investigated further.

### Aliases in the current code

| Legacy name | Current name | State |
|---|---|---|
| `DSH_HOME` | `TA_HOME` | Fallback present; 14 spec references. |
| `manifest.dsh` | `manifest.ta` | `manifest.ta ?? manifest.dsh` inline at six sites in five files. No single resolver and no legacy-key tests. Decision 3, not changed. |
| `dsh-resource://` | `ta-resource://` | No references in non-test source; no alias test. |
| `dsh_session_log`, `dsh_plugin_packages` | `ta_*` | Still the type keys; no migration. Decision 3, not changed. |
| `dsh-*` Cordis ids | `ta-*` | Normalized in `packages/boot/app-boot/src/plugin-aliases.ts`. |
| `DSH_BUILD_FACE` | `TA_BUILD_FACE` | Renamed in code; `*.zh.md` keep the old name (frozen). |
| `DSH_SNAPSHOT` (headless harness) | `TA_SNAPSHOT` | Headless harness still reads `DSH_SNAPSHOT`; `test:snapshot:record` sets `TA_SNAPSHOT`. Not changed. |

### Gate results

Node 24.21.0 first on PATH and `CI=true` so pnpm does not stop for a `node_modules` purge prompt without a TTY. Branch results are from `C:\Users\eddym\Downloads\traceagent-purge-dsh`; `main` results are from `C:\Users\eddym\Downloads\traceagent-main-verify`, run one at a time.

| Gate | Branch | Main | Notes |
|---|---|---|---|
| `typecheck` | pass | pass | |
| `lint` | pass | see below | |
| `build` | pass | see below | |
| `hygiene` | fail (6 sections) | fail (8 sections) | Shared: constraints (`skill-filesystem` bundled-skills `files`), package invariants (3 README companion sentences), package dependencies, client UI i18n, Cordis config, runtime closure. Main only: built package invariants, publint. Branch only: none. |
| `doc-sync` | fail (6 sections) | fail (9 sections) | Shared: markdown links, documentation build, doc-typecheck, export jsdoc, subsystem pages, package paths. Main only: client catalog, config catalog, package README model experience. Branch only: none. |
| `duplication` | fail (44 clones) | fail (44 clones) | Preexisting. |
| `test:snapshot` | fail (19) | fail (98, before the branch fixes) | See the snapshot section. |
| `test:coverage` (isolated) | fail: 33 files, 78 tests | fail: 34 files, 93 tests | See below. |

Coverage, one run at a time:

- Branch: 33 failed files, 1408 passed; 78 failed tests, 24139 passed.
- Main: 34 failed files, 1404 passed; 93 failed tests, 24092 passed.
- Failing only on the branch (7 files): `packages/client/resources/tests/resources.client.spec.ts` (test reads the `ta-resource` host); `packages/experimental/webworker-runtime/tests/vfs-example-fixture.spec.ts`; `packages/lsp/lsp-defaults/tests/defaults.spec.ts` (timeout); `packages/preset/agent-presets/tests/persona.spec.ts`; `packages/session/session-checkpoint-policy/tests/undo-revision.spec.ts` (120 s timeout); `packages/test-support/llm-replay/tests/session-format-corpus.spec.ts` (`snapshots/sdk/session-title-after-turn/session.v2.jsonl` fails restoration with `session/title-llm-request messages do not represent messageSeqs`; the fixture is byte-identical to base, so the cause is in the scenario config or validator, not yet investigated); `scripts/gen-third-party-notices.spec.ts` (expected: the frozen `THIRD_PARTY_NOTICES.md` is base content and the generator output has the renamed prose).
- Failing only on main: 8 files, not analyzed.

### Sweep

`tgrep "(?i)dsh"` in the branch worktree: 2,408 lines in 763 files. Excepted by rule (frozen `*.zh.md`, `*.i18n.yaml`, `vendor/`, `THIRD_PARTY_NOTICES.md`, root `README*.md`, generated `lib/`): 381 files. Remaining: 382 files. Of these, 238 are under `snapshots/`, mostly recorded session logs and fixtures that must not be edited; 93 under `packages/`; 23 under `scripts/`; 21 under `apps/`.

### Smoke test

`pnpm traceagent dev --no-build --no-open` with `CI=true` answered HTTP 200 on `http://127.0.0.1:3080/`, title `TraceAgent`, showing "Choose workspace", with no console errors. An old session in `~/.ta` was not opened. The server was stopped.

## Proposal

1. Owner decision 3: a single resolver for `manifest.dsh` with a one-time deprecation warning and tests; and whether persisted names `dsh_session_log` and `dsh_plugin_packages` may change, which may require a `SESSION_FORMAT_VERSION` decision.
2. Owner decision 4: frozen `THIRD_PARTY_NOTICES.md` versus the generator's renamed prose; the freshness check fails until one of them changes.
3. Triage the remaining 19 snapshot failures per group above, and the 7 branch-only coverage files.
4. Fix or document the `hygiene` and `doc-sync` sections that fail on both branches.
5. Finish the `dsh` sweep in `packages/`, `apps/`, `scripts/` and `python/`.

## Alternatives considered

- Revert the branch and redo the rename in smaller steps. Rejected: the commits keep the work, and most of the rename is correct.
- Regenerate snapshot fixtures for Windows. Rejected: the fixtures are recorded history.
- Exclude package-less directories in `tsdown.config.ts`. Rejected: it hides a structure violation that hygiene reports on purpose.

## Acceptance criteria

- `typecheck`, `lint`, `build` pass on the branch (met).
- Each remaining `hygiene`, `doc-sync`, `test:coverage` and `test:snapshot` failure is either fixed or listed here with a `main` comparison.
- Every legacy name in the alias table has a test that proves the legacy input still works.
- The sweep returns only the documented exceptions.

## Risks

- About 380 files with legacy names remain outside the exceptions; the sweep cannot reach zero without editing recorded history.
- Hooks regenerate `THIRD_PARTY_NOTICES.md` when package sources change, so the frozen file can drift.
- Hooks run lint and notices generation on each commit; large batches take a long time.
