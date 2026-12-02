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
- Environment: `TA_HOME`, `TA_BUILD_FACE`, and the snapshot harness variables `TA_SNAPSHOT*`, `TA_PERMISSION_MODE`, `TA_TELEMETRY_DISABLED`, `TA_TEST_CHILD_*`, `TA_SUBAGENT_PUBLISHED_FAILURE` replace their `DSH_*` twins. The patched `node-pty` spawn-helper variable is now `TA_NODE_PTY_SPAWN_HELPER` with `DSH_NODE_PTY_SPAWN_HELPER` still read after it.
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
- The WebWorker VFS preview generator changed its cwd to `/ta/workspace` while the committed generations stayed under `--dsh-workspace--`. The generation move was reverted: history stays at its committed path and the current generator output is added beside it.
- The `node-pty` patch renamed its spawn-helper variable without a reader, which changed the pnpm patch hash; a stale store entry left `node-pty` unresolvable for some suites. The legacy name is read again after the new one.
- Proposed notes and the GIF skill still used `DSH_HOME`; they now use `TA_HOME` and `TA_AGENTS_HOME`.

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
| `DSH_NODE_PTY_SPAWN_HELPER` | `TA_NODE_PTY_SPAWN_HELPER` | The patch reads the new variable first, then the legacy one. |
| `dsh-tool-bash` | `ta-tool-bash` | Alias regression test in `app-boot`; verified through `--dump-config`. |

### Survivors with reasons

`tgrep --no-index -P "(?-i:\bdsh\b|DSH|dsh-|dsh_|-dsh)"` outside frozen files returns 264 files on the branch, against 1699 on `main`. Of the 264, 231 are recorded Session fixtures and generated snapshot sidecars, 10 are the Python-runtime recorded fixtures, and the rest are alias implementations, tests, the restored VFS history, and the `node-pty` patch. Every one is one of:

- **Recorded history (191 `.jsonl` under `snapshots/`, `scripts/snapshots/`, plus the restored VFS generations)**: committed Session fixtures that replay as input and expected output. They keep `Current DSH file policy`, `$DSH_*`, `/dsh/workspace`, `--dsh-workspace--` directory names, and `dsh-session-title-llm` because a fixture records what the shipped writer produced at recording time. `snapshots/AGENTS.md` forbids rewriting them outside an owner-recorded refresh.
- **Generated sidecars (24 `tool-schemas*.json`, 5 `system-prompt.expected.md`)**: the human-readable owners of tokenized prompts and schemas. Replay compares the tokens in the fixture, not the sidecar text, so stale wording cannot fail a run. Refreshing them needs a POSIX host (a Windows refresh substitutes `pwsh` for `bash`); they stay until the next POSIX `test:snapshot:refresh`.
- **Fixture-coupled scenario ids (9 `.yml`)**: `snapshots/sdk/subagent-dsh-sdk-*` keep their directory and entry names because the recorded tool names (`subagent_dsh_sdk`) and the scenario/composition/class names in `snapshot.yml` are part of that recording. Their package and fixture references point at `subagent-sdk`.
- **PTY fixture prompt (1 `.mjs`)**: `dsh> ` is the shell prompt recorded by the sandbox PTY backend.
- **Harness legacy inputs (1 `.ts`)**: `snapshots/session/headless.snapshot.ts` reads `.dsh` home layouts inside recorded workspaces, falls back to `DSH_SNAPSHOT`, and writes the editing skill under the `.dsh` home the `agent-instructions` scenario records.
- **Alias implementations and their tests (`home-paths`, `package-manifest`, `app-boot`, `deepseek-llm-api-extensions`, `workspace-path`, `resources`, `session-format-v0-to-v1`)**: these files exist to read the legacy spelling; removing the spelling would delete the coverage.
- **Legacy link and anchor aliases (`scripts/project-doc-site.ts`, `scripts/verify-md-links.ts`)**: frozen translated and archived documents still link through the old package and anchor names.
- **Old npm product references (`install.mjs`, root `AGENTS.md`, `docs/subsystems/client-resources.md`, the `node-pty` patch)**: the separate `dsh` npm program, its `~/.dsh` home, the legacy scheme rows those documents describe, and the spawn-helper variable an external embedded runtime may still set.
- **Typert generator exception**: `packages/typert/generator/src/analyzer.ts` keeps `manifest.ta ?? manifest.dsh` inline. The generator publishes with no TraceAgent workspace dependency beyond Cordis; importing `@eddym06/traceagent-package-manifest` would add one and invert the package build order. A local comment records the reason.

`THIRD_PARTY_NOTICES.md`, root `README*.md`, `*.zh.md`, `*.i18n.yaml`, archived and implemented notes, and `vendor/` are frozen and are excluded from the sweep. The badge URL `powered_by-dsh` survives only in the eight frozen `docs/cordis-tutorial/*.zh.md` pages; the tracked asset is already `ta-badge.png` and every English page uses `powered_by-ta`.

### Gate results

Node 24.21.0 first on `PATH` and `CI=true`. Branch results come from `C:\Users\eddym\Downloads\traceagent-purge-dsh`; `main` results from `C:\Users\eddym\Downloads\traceagent-main-verify`, one gate at a time.

| Gate | Branch | Main | Notes |
|---|---|---|---|
| `install` | pass | pass | Lockfile carries the new root dependency and the `node-pty` patch hash. |
| `typecheck` | pass | pass | |
| `lint` | pass | fail (1 error) | `main` rejects an unnecessary `as never` in `packages/memory/agent-memory/tests/index.spec.ts`; the branch already removed it. |
| `verify:workspace` | pass | pass | |
| `build` | pass | pass | |
| `test:snapshot` | 9 failed / 25 passed / 99 skipped | 98 failed / 25 passed / 10 skipped | The branch's platform marks remove every `bash`/POSIX-shell scenario from the Windows run. |
| `test:coverage` | 76 failed tests / 24148 passed | 96 failed tests / 24108 passed | Failing-file sets differ run to run because the shared host times out under load; every file that failed only on the branch passes isolated on both trees. |
| `hygiene` | 6 sections fail | 6 sections fail | Identical sections: constraints (`skill-filesystem` bundled-skills `files`), package dependencies (2 client-face rows), package invariants (3 README companion sentences), client UI i18n (8 hard-coded strings), Cordis config (`presets/ask/agent.cordis.yml` missing), runtime closure (`tool-next-actions` absent from the Python runtime). The branch fixed source-adjacent emit (committed `src/*.d.ts` build output). |
| `doc-sync` | 6 sections fail | 9 sections fail | Shared: doc-typecheck (`workspace-merge` README, `task-surface.zh.md`, `IDENTIDAD-TRACEAGENT.md`), documentation build (dead `http://localhost:3000` link), markdown links (a broken relative link in an implemented note), export jsdoc (`web-search-obscura` missing `@param`), subsystem pages (`packages/browser`, `packages/memory` have no group README), package paths (an implemented note points at a removed locale file). `main` alone fails client catalog, config catalog, and package README model experience; the branch's rename and README fixed all three. |
| `duplication` | 44 clones | 44 clones | Preexisting. |

### Snapshot failures that remain

The branch marks `platform: posix` on the scenarios whose fixtures encode `bash`, a POSIX shell hook, a POSIX attachment path, or a duplicate `pwsh` mount: 61 headless, 18 SDK, the four POSIX-shell hook scenarios, `read-image-attachment-path`, and now the ACP `cancel`, `escalation-approved`, `escalation-rejected`, `image-compaction`, plus `subagent-acp-diagnostic`.

The 9 that still fail were each executed on both trees and fail there too:

- **Windows path tokenization (7)**: `web-fetch`, `web-search-endpoint-guidance`, `skill-load`, `session-reference-spill`, `session-sandbox-root`, `ptc-workspace-context`, and ACP `fs-escalation-approved`. A JSON-escaped Windows cwd (`C:\\Users\\…`) misses the `{{cwd}}` replacement, and the recorded scenario text then differs. Owner decision: a Windows limitation that also fails on `main`; the normalizer stays.
- **Windows-only pwsh scenarios (2)**: `pwsh-tool-turn` and `persistent-pwsh-tool-turn`. Their fixtures predate the product rename (they record `DSH file policy`) because they can only be re-recorded on Windows, and `persistent-pwsh-tool-turn` composes a second `tool-pwsh` while the win32 base already mounts one.

`main` cannot run these to the assertion on this host because its checkout resolves a dangling patched `node-pty` store entry, so it stops at plugin load. The branch therefore confirms attribution from the same scenario failing there plus byte-identical fixtures: every remaining scenario directory differs from `base` only in `cordis*.yml` env/helper renames.

### Coverage of the branch-only failures

Each file that failed only on the branch in the full coverage runs was rerun isolated, one at a time, on both trees:

- `packages/client/resources/tests/resources.client.spec.ts`, `packages/preset/agent-presets/tests/persona.spec.ts`, `packages/test-support/llm-replay/tests/session-format-corpus.spec.ts`, `scripts/gen-third-party-notices.spec.ts`, `packages/experimental/webworker-runtime/tests/vfs-example-fixture.spec.ts`: fixed earlier in the branch.
- `apps/desktop/tests/macos-signature.spec.ts`, `packages/session/session-checkpoint-policy/tests/undo.spec.ts`, `packages/session/session-persistence-jsonl/tests/content-admission.spec.ts`, `packages/session/session-projection-cache/tests/fixtures.spec.ts`, `packages/lsp/lsp-stdio/tests/lifecycle.spec.ts`, `packages/shell/pwsh-local/tests/executor.spec.ts`, `packages/shell/tool-pwsh-persistent/tests/loader-composition.spec.ts`: every one is a load timeout in the full run and passes isolated on both trees (125 passed, 1 skipped in the five-file rerun).
- `packages/experimental/webworker-packer/tests/image-loadable.spec.ts`: a real branch consequence of restoring the VFS generations, fixed by counting both committed workspace directories.

### Hands-on checks

- **Desktop** (`pnpm run start:desktop`, temp `TA_HOME`, mock LLM on `DEEPSEEK_BASE_URL`): the window opened, the host started (inspector on 9230) and wrote the home, the seeded workspace appeared, a session was created and sent a prompt, the mock's `read` call ran ("leyó 1 archivo"), and `Browser.close` left no Electron or host process. Two environment notes: port 9222 is owned by an unrelated Lenovo Vantage widget, so the renderer debug port moved to 9333; and the native directory picker stayed on "Waiting for the file explorer…" because a native modal cannot be driven over CDP, so the workspace registry was seeded instead. `apps/desktop/src` carries no `dsh` text other than the intentional legacy-key deletion.
- **Web** (`traceagent --profile web`, temp `TA_HOME`, headless Chrome over CDP): the mock's `write` call created the file and the Undo flow (`Deshacer cambios` → `Deshacer 1 archivo(s)`) restored `original_content`. The first attempt without reading failed with the observation-policy error, which is the documented guard; the checks then disabled that row through `--patch`. A headless CLI run with a scripted `subagent` call started a child Session beside the parent. No MCP server was configured in the temporary home, so MCP was not exercised.
- **Aliases**: `--dump-config` with two patches that insert and then disable `dsh-tool-todo` composes the row as `ta-tool-todo` with `disabled: true`, and a patch targeting an unknown old id fails loudly. A headless run with only `DSH_HOME` set wrote its session under that home and left `~/.ta` untouched.

## Proposal

1. Re-record the Windows-only pwsh scenarios on a Windows host with a key so their fixtures pick up the post-rename product text.
2. Refresh the generated snapshot sidecars on a POSIX host.
3. Decide whether the scenario directories `snapshots/sdk/subagent-dsh-sdk-*` may move; moving them also moves committed Session generations.
4. Reverse the `powered_by-dsh` badge in the eight frozen `docs/cordis-tutorial/*.zh.md` pages, which needs a translation update the freeze forbids today.
5. Fix the six shared `hygiene` and six shared `doc-sync` sections that also fail on `main`.

## Alternatives considered

- Revert the branch and redo the rename in smaller steps. Rejected: the commits keep the work and most of the rename is correct.
- Regenerate snapshot fixtures on Windows. Rejected: a Windows refresh substitutes `pwsh` for `bash` and rewrites the wrong transcript.
- Keep the recorded v2/VFS generations only under their renamed directory. Rejected: `snapshots/AGENTS.md` forbids moving committed generations; the current generator output is added beside the history instead.
- Drop `DSH_NODE_PTY_SPAWN_HELPER` outright. Rejected: an external embedded runtime may still set it, so the patch reads the new name first and the old one after.
- Exclude package-less directories in `tsdown.config.ts` to silence hygiene. Rejected: it hides a structure violation the gate reports on purpose.

## Acceptance criteria

- `typecheck`, `lint`, `build`, and `verify:workspace` pass on the branch (met).
- Every remaining `hygiene`, `doc-sync`, `test:coverage`, and `test:snapshot` failure is either fixed or listed here with a `main` comparison (met).
- Every legacy name in the alias table has a test that proves the legacy input still works (met; the id and home aliases were also exercised at runtime).
- The sweep returns only the documented exceptions (met; 264 files, all classified above).

## Risks

- A later sweep can re-break the alias reads the same way this branch did: duplicating the preferred name instead of keeping the legacy fallback. The `install.mjs`, persona, headless-harness, and `node-pty` defects all had that cause.
- Editing a pnpm patch changes its hash, so every checkout sharing a virtual store must reinstall before suites that load the patched package can run.
- Generated sidecars drift silently because replay compares tokens, not sidecar prose.
- Hooks regenerate `THIRD_PARTY_NOTICES.md` when package sources change, so the frozen file can drift.
