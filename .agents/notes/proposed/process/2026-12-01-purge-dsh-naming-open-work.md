# Agent Note: purge DSH naming open work

Status: proposed

## Problem

Branch `refactor/purge-dsh-naming` removes the `dsh` and "DeepSeek Harness" names from TraceAgent (now `ta`/`TraceAgent`) and keeps old names readable through aliases. The rename swept packages, skills, CSS tokens, home/API names, durable type keys, Cordis plugin ids, environment variables, and documentation. This note records what changed, the alias table, the failures the rename caused, every surviving legacy spelling with its reason, the gate results on the branch versus `main`, and what remains.

The accepted policy is asymmetric: TraceAgent spellings (`ta`, `TA_*`, `ta-*`, `ta_*`, `ta-resource://`, `ta-session:`) always win, and a legacy spelling is read only where the value can already exist on disk, in a user's environment, in configuration, or in published data.

## Findings

### What the branch renamed

- Package directories and npm names: `subagent-dsh-sdk` → `subagent-sdk`; frozen `README.zh.md`/`README.i18n.yaml` moved with it through `git mv` (owner decision 1).
- Manifest namespace: `package.json.ta` replaces `package.json.dsh`; `resolveTaNamespace(manifest)` in `@eddym06/traceagent-package-manifest` is the single reader and prefers `ta`.
- Cordis ids: `ta-*` replaces `dsh-*`, normalized at load by `taCordisId` in `@eddym06/traceagent-app-boot`.
- Environment: `TA_HOME`, `TA_BUILD_FACE`, and the snapshot harness variables `TA_SNAPSHOT*`, `TA_PERMISSION_MODE`, `TA_TELEMETRY_DISABLED`, `TA_TEST_CHILD_*`, `TA_SUBAGENT_PUBLISHED_FAILURE` replace their `DSH_*` twins.
- Durable extension type keys: `ta_session_log` and `ta_plugin_packages` replace `dsh_session_log` and `dsh_plugin_packages`.
- Resource schemes: `ta-resource://` and `ta-session:` replace the legacy spellings.
- Prose, prompts, plugin ids, skill names, tokens, and Spanish documentation; the recorded product name in model-visible text is "TraceAgent".

### Rename defects found and fixed

Each was a mechanical sweep error, not a design choice:

- `install.mjs` duplicated `TA_HOME` where the legacy fallback belonged, so `DSH_HOME` stopped working. Restored `[TA_HOME, DSH_HOME]`.
- `install.mjs` and root `AGENTS.md` described the old npm package as "`ta`". The old npm package is `dsh` and lives in `~/.dsh`.
- The Creator persona and its spec became `${TA_HOME:-${TA_HOME:-$HOME/.ta}}` and asserted the text both contains and excludes `.ta`. Restored `${TA_HOME:-${DSH_HOME:-$HOME/.ta}}`.
- `apps/web/tests/permission-policy-context.e2e.ts` expected "Current TA file policy" while `sandbox-policy` emits "Current TraceAgent file policy".
- The headless snapshot harness still exported `DSH_SNAPSHOT*` while `llm-replay`, `app-boot`, and the SDK/ACP harnesses already read `TA_SNAPSHOT*`, so replay inputs fell back to per-scenario config only.
- `snapshots/sdk/subagent-dsh-sdk-*` composed `@eddym06/traceagent-subagent-dsh-sdk` and fixture paths that the package rename removed.
- `session-format-v0-to-v1` rejected the released plugin id `dsh-session-title-llm`, so every released v0 fixture with a title request failed restoration.
- The `protocolOf` test asked for `DSH-RESOURCE://` while the scheme had become `ta-resource`.
- `packages/util/package-manifest` shipped committed `src/*.d.ts` build output beside its sources.
- The WebWorker VFS preview fixture kept the pre-rename cwd after its generator changed.

### Aliases in the current code

| Legacy name | Current name | State |
|---|---|---|
| `DSH_HOME`, `DSH_*` | `TA_HOME`, `TA_*` | Read once and mapped in `@eddym06/traceagent-home-paths`; Python runtime does the same for child processes. |
| `manifest.dsh` | `manifest.ta` | `resolveTaNamespace` is the only reader; `ta` wins. Type-only declaration in `TaPackageManifest`. |
| `dsh-*` Cordis ids | `ta-*` | `taCordisId` rewrites patch ids and inserted entries before composition. |
| `dsh_` extension-name prefix | `ta_` | `deepseek-llm-api-extensions` renames a registered `dsh_*` field to `ta_*`. |
| `dsh-session-title-llm` | `ta-session-title-llm` | The v0→v1 validator accepts both; released recordings carry the old id. |
| `dsh-resource://`, `dsh-session:` | `ta-resource://`, `ta-session:` | Legacy scheme text stays readable as data; new writes use the TA scheme. |
| `DSH_SNAPSHOT` (harness) | `TA_SNAPSHOT` | The headless harness reads `TA_SNAPSHOT` and falls back to `DSH_SNAPSHOT`. |
| `dsh-tool-bash` | `ta-tool-bash` | Alias regression test in `app-boot`. |

### Survivors with reasons

`tgrep --no-index -P "(?-i:\bdsh\b|DSH|dsh-|dsh_|-dsh)"` outside frozen files returns 257 files on the branch, against 1699 on `main`. Of the 257, 231 are recorded Session fixtures and generated snapshot sidecars and 26 are alias implementations or their tests. Every one is one of:

- **Recorded history (191 `.jsonl` under `snapshots/` and `scripts/snapshots/`)**: committed Session fixtures that replay as input and expected output. They keep `Current DSH file policy`, `$DSH_*`, `/dsh/workspace`, `--dsh-workspace--` directory names, and `dsh-session-title-llm` because a fixture records what the shipped writer produced at recording time. Replay compares selected generations; `snapshots/AGENTS.md` forbids rewriting them outside an owner-recorded refresh.
- **Generated sidecars (24 `tool-schemas*.json`, 5 `system-prompt.expected.md`)**: the human-readable owners of tokenized prompts and schemas. Replay compares the tokens in the fixture, not the sidecar text, so stale wording cannot fail a run. Refreshing them needs a POSIX host (a Windows refresh substitutes `pwsh` for `bash`); they stay until the next POSIX `test:snapshot:refresh`.
- **Fixture-coupled scenario ids (9 `.yml`)**: `snapshots/sdk/subagent-dsh-sdk-*` keep their directory and entry names because the recorded tool names (`subagent_dsh_sdk`) and the scenario/composition/class names in `snapshot.yml` are part of that recording. Their package and fixture references now point at `subagent-sdk`.
- **PTY fixture prompt (1 `.mjs`)**: `dsh> ` is the shell prompt recorded by the sandbox PTY backend.
- **Harness legacy inputs (1 `.ts`)**: `snapshots/session/headless.snapshot.ts` reads `.dsh` home layouts inside recorded workspaces, falls back to `DSH_SNAPSHOT`, and writes the editing skill under the `.dsh` home the `agent-instructions` scenario records.
- **Alias implementations and their tests (`home-paths`, `package-manifest`, `app-boot`, `deepseek-llm-api-extensions`, `workspace-path`, `resources`)**: these files exist to read the legacy spelling; removing the spelling would delete the coverage.
- **Legacy link and anchor aliases (`scripts/project-doc-site.ts`, `scripts/verify-md-links.ts`)**: frozen translated and archived documents still link through the old package and anchor names.
- **Old npm product references (`install.mjs`, root `AGENTS.md`, `packages/util/workspace-path/tests`, `docs/subsystems/client-resources.md`)**: the separate `dsh` npm program, its `~/.dsh` home, and the legacy scheme rows those documents describe.
- **Typert generator exception**: `packages/typert/generator/src/analyzer.ts` keeps `manifest.ta ?? manifest.dsh` inline. The generator publishes with no TraceAgent workspace dependency beyond Cordis; importing `@eddym06/traceagent-package-manifest` would add one and invert the package build order. A local comment records the reason.

`THIRD_PARTY_NOTICES.md`, root `README*.md`, `*.zh.md`, `*.i18n.yaml`, archived notes, and `vendor/` are frozen and are excluded from the sweep.

### Gate results

Node 24.21.0 first on `PATH` and `CI=true`. Branch results come from `C:\Users\eddym\Downloads\traceagent-purge-dsh`; `main` results from `C:\Users\eddym\Downloads\traceagent-main-verify`, one gate at a time.

| Gate | Branch | Main | Notes |
|---|---|---|---|
| `install` | pass | pass | Lockfile regenerated for the new root dependency. |
| `typecheck` | pass | pass | |
| `lint` | pass | fail (1 error) | `main` rejects an unnecessary `as never` in `packages/memory/agent-memory/tests/index.spec.ts`; the branch already removed it. |
| `verify:workspace` | pass | pass | |
| `build` | pass | pass | |
| `test:snapshot` | 14 failed / 25 passed / 94 skipped | 98 failed / 25 passed / 10 skipped | The branch's platform marks remove the headless and SDK `bash` failures. |
| `test:coverage` | 32 failed files / 77 failed tests / 1410 passed | 39 failed files / 101 failed tests / 1402 passed | `session-checkpoint-policy/undo-revision` times out under full-suite load on both trees and passes isolated on both. |
| `hygiene` | 6 sections fail | 6 sections fail | Identical sections: constraints (`skill-filesystem` bundled-skills `files`), package dependencies (2 client-face rows), package invariants (3 README companion sentences), client UI i18n (8 hard-coded strings), Cordis config (`presets/ask/agent.cordis.yml` missing), runtime closure (`tool-next-actions` absent from the Python runtime). The branch fixed source-adjacent emit (committed `src/*.d.ts` build output). |
| `doc-sync` | 6 sections fail | 9 sections fail | Shared: doc-typecheck (`workspace-merge` README, `task-surface.zh.md`, `IDENTIDAD-TRACEAGENT.md`), documentation build (dead `http://localhost:3000` link), markdown links (a broken relative link in an implemented note), export jsdoc (`web-search-obscura` missing `@param`), subsystem pages (`packages/browser`, `packages/memory` have no group README), package paths (an implemented note points at a removed locale file). `main` alone fails client catalog, config catalog, and package README model experience; the branch's rename and README fixed all three. |
| `duplication` | 44 clones | 44 clones | Preexisting. |

### Snapshot failures that remain

`main` and the branch fail the same Windows scenarios. The branch additionally marks five scenarios `platform: posix`, which removes their Windows failures without touching a fixture: the four POSIX-shell hook scenarios (`hook-cc-stop-continue`, `hook-codex-stop-continue`, `hook-cc-promptsubmit-block`, `hook-codex-promptsubmit-block`) and `read-image-attachment-path` (its replay substitution embeds a POSIX path inside a JSON string).

The 14 that still fail, by cause:

- **Windows path tokenization (6)**: `web-fetch`, `web-search-endpoint-guidance`, `skill-load`, `session-reference-spill`, `session-sandbox-root`, `ptc-workspace-context`. A JSON-escaped Windows cwd (`C:\\Users\\…`) misses the `{{cwd}}` replacement. Owner decision: a Windows limitation that also fails on `main`; the normalizer stays.
- **Windows-only pwsh scenarios (2)**: `pwsh-tool-turn` and `persistent-pwsh-tool-turn`. Their fixtures predate the product rename (they record `DSH file policy`) because they can only be re-recorded on Windows, and `persistent-pwsh-tool-turn` composes a second `tool-pwsh` while the win32 base already mounts one.
- **ACP (5)**: `cancel`, `escalation-approved`, `escalation-rejected`, `fs-escalation-approved`, `image-compaction`. Their pinned header or replay script assumes the `bash` tool and the checkpoint journal that win32 disables.
- **Subagent ACP diagnostic (1)**: `subagent-acp-diagnostic` pins a request header recorded with `bash`; win32 mounts `pwsh`.

### Coverage of the branch-only failures

Each file was rerun isolated, one at a time. The full branch run reports 32 failed files and 77 failed tests, against 39 and 101 on `main`; none of the seven below is among the branch's failures.

- `packages/client/resources/tests/resources.client.spec.ts`: fixed (the case test now spells `TA-RESOURCE://`).
- `packages/experimental/webworker-runtime/tests/vfs-example-fixture.spec.ts`: fixed (fixtures regenerated from the generator; the v2 generations moved to the `--ta-workspace--` directory the spec now names).
- `packages/preset/agent-presets/tests/persona.spec.ts`: fixed (restored the `DSH_HOME` fallback).
- `packages/test-support/llm-replay/tests/session-format-corpus.spec.ts`: fixed (the v0 validator accepts both title plugin ids; the corpus inventory keys follow the regenerated VFS fixture). The previously unexplained `session-title-after-turn` failure had this cause.
- `scripts/gen-third-party-notices.spec.ts`: passes with the regenerated notices.
- `packages/lsp/lsp-defaults/tests/defaults.spec.ts`: passes isolated (6 tests, 2.4 s); the earlier failure was a timeout under full-suite load.
- `packages/session/session-checkpoint-policy/tests/undo-revision.spec.ts`: passes isolated (33 tests, 61.8 s, close to its budget); the earlier failure was a timeout under full-suite load.

### Smoke test

`pnpm traceagent dev --no-build --no-open` served `http://127.0.0.1:3080/?token=…` with HTTP 200, title `TraceAgent`, 34,518 response bytes, a signed `ta-auth-…` cookie, and no server or client build errors. `~/.ta/sessions` holds earlier sessions. Opening one needs a browser, which this environment does not provide, so the render of an old session was not observed. The server was stopped and no matching Node process was left running.

## Proposal

1. Re-record the Windows-only pwsh scenarios on a Windows host with a key so their fixtures pick up the post-rename product text.
2. Refresh the generated snapshot sidecars on a POSIX host.
3. Mark the remaining `bash`-dependent ACP and subagent scenarios with `platform: posix`, or re-record them against a win32 tool set, whichever the owner prefers.
4. Fix the six shared `hygiene` and six shared `doc-sync` sections that also fail on `main`.
5. Decide whether the scenario directories `snapshots/sdk/subagent-dsh-sdk-*` may move; moving them also moves committed Session generations.

## Alternatives considered

- Revert the branch and redo the rename in smaller steps. Rejected: the commits keep the work and most of the rename is correct.
- Regenerate snapshot fixtures on Windows. Rejected: a Windows refresh substitutes `pwsh` for `bash` and rewrites the wrong transcript.
- Move the recorded v2 VFS generations instead of regenerating. Rejected: the spec derives the directory from the generator's cwd, so the committed path must follow the generator while the bytes stay historical.
- Exclude package-less directories in `tsdown.config.ts` to silence hygiene. Rejected: it hides a structure violation the gate reports on purpose.

## Acceptance criteria

- `typecheck`, `lint`, `build`, and `verify:workspace` pass on the branch (met).
- Every remaining `hygiene`, `doc-sync`, `test:coverage`, and `test:snapshot` failure is either fixed or listed here with a `main` comparison (met).
- Every legacy name in the alias table has a test that proves the legacy input still works (met).
- The sweep returns only the documented exceptions (met; 257 files, all classified above).

## Risks

- A later sweep can re-break the alias reads the same way this branch did: duplicating the preferred name instead of keeping the legacy fallback. The `install.mjs`, persona, and headless-harness defects all had that cause.
- Generated sidecars drift silently because replay compares tokens, not sidecar prose.
- Hooks regenerate `THIRD_PARTY_NOTICES.md` when package sources change, so the frozen file can drift.
- Pre-commit lint and notices generation run on every commit; large batches are slow.
