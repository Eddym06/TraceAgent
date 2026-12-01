# Agent Note: purge DSH naming open work

Status: proposed

## Problem

Branch `refactor/purge-dsh-naming` is meant to remove the `dsh` and "DeepSeek Harness" names from TraceAgent and keep old names readable through aliases. The branch was not in a state to merge: about 1,800 files were uncommitted, the snapshot suite reported 100 failures, and several gates failed. This note records what was verified, why the snapshot failures happen, which gates fail, and what remains. It does not record a completed rename.

## Findings

### Work saved and cleaned up

- The uncommitted tree was committed by area with WIP messages, including a commit that restored the archived Agent Notes under `.agents/notes/implemented/**` to base `9ce4687` file by file.
- Historical fixtures were restored to their base paths. Two snapshot directories had been renamed from `subagent-dsh-sdk-*` to `subagent-sdk-*`, which moved committed `session*.jsonl` fixtures; the old paths were restored and the new copies removed.
- Frozen files were restored to base where the branch had changed them: `vendor/README.md` and `THIRD_PARTY_NOTICES.md`. The `README.zh.md` and `README.i18n.yaml` of the renamed package were also restored to their base paths, which is the cause of the hygiene and typecheck failures listed below.

### Snapshot failures are not caused by missing aliases

`pnpm run test:snapshot` on `main` (worktree at `9ce4687`, same machine, Node 24.21.0, Windows) gives the same result as the branch: 98 failed tests, 25 passed, 10 skipped, and the same set of 70 distinct failing test titles. The failures predate this branch.

The failing headless scenarios expect a `bash` tool in the request schema that the Windows build does not send. The base bundle patch (`packages/bundle/base/cordis.patch.yml`) carries `disabled: !!js process.platform === 'win32'` on the `bash-sandbox` and `tool-bash` rows, so the bash tool is intentionally absent on win32. The snapshot harness documents that replay fixtures target macOS and Linux, and that scenarios needing a POSIX host must declare `posixOnly`; the headless scenarios here do not.

The subagent-acp snapshot tests also fail with `Cannot find module 'C:\C:\Users\...\mock-acp-server.ts'`, a doubled drive prefix from path joining on Windows. This is pre-existing too.

The SDK scenarios fail with `JsonRpcResponseError: cannot create effect on inactive context`. This message is generic Cordis output. Its origin was not traced in this pass.

The alias hypothesis (plugin ids `dsh-*` not resolved by the loader) is not supported by these failures: `plugin-aliases.ts` already normalizes `dsh-` ids in patch selectors and inserted entries, and the failures are reproduced on `main`.

### Aliases in the current code

| Legacy name | Current name | State |
|---|---|---|
| `DSH_HOME` | `TA_HOME` | Read with fallback; covered by 14 spec references. |
| `manifest.dsh` | `manifest.ta` | Read as `manifest.ta ?? manifest.dsh` at six sites in five files (`packages/boot/app-boot/src/profile.ts` twice, `packages/experimental/webworker-packer/src/repository.ts`, `packages/typert/generator/src/analyzer.ts`, `packages/test-support/client-runtime/src/assembly/bundle-roster.ts`, `apps/desktop/src/project-manager.ts`). No single resolver and no tests for the legacy key. |
| `dsh-resource://` | `ta-resource://` | No references left in non-test source; no alias test. |
| `dsh_session_log`, `dsh_plugin_packages` | `ta_*` | Still the type keys in `packages/session/session-log-deepseek/src/types.ts` and `packages/llm/plugin-package-inventory-deepseek/src/types.ts`; no migration or alias tests. |
| `dsh-*` Cordis ids | `ta-*` | Normalized for patch selectors and inserted entries in `packages/boot/app-boot/src/plugin-aliases.ts`. |
| `TA_BUILD_FACE` | (was `DSH_BUILD_FACE`) | Root `tsdown.config.ts`, `package.json` and client config read `TA_BUILD_FACE`. English docs were updated; `*.zh.md` files still mention `DSH_BUILD_FACE` and are frozen. |

### Gate results

Each gate was run in `C:\Users\eddym\Downloads\traceagent-purge-dsh` with Node 24.21.0 first on PATH and `CI=true` set so pnpm does not stop for a `node_modules` purge prompt without a TTY. Results on `main` were taken from `C:\Users\eddym\Downloads\traceagent-main-verify`.

| Gate | Branch | Main | Notes |
|---|---|---|---|
| `pnpm install` | pass | not run | |
| `pnpm run typecheck` | fail | pass | Caused by the leftover package directory described below. |
| `pnpm run lint` | fail | not run | Runs `build:lib:host` first, so it fails at the same step. |
| `pnpm run verify:workspace` | pass | not run | |
| `pnpm run build` | fail | not run | `build:lib` exits 1 at the same tsdown step. |
| `pnpm run hygiene` | fail | fail | Shared: constraints (`skill-filesystem` bundled-skills `files` entry), package invariants (three README companion sentences), package dependencies, client UI i18n, runtime closure, Cordis config. Branch-only: constraints also reports `packages/subagent/subagent-dsh-sdk` as a directory with no package.json. Main also reports publint and built package invariants, which were not reached on the branch. |
| `pnpm run doc-sync` | fail | fail | Shared: markdown links, doc-typecheck, documentation build, export jsdoc, subsystem pages, package paths. Main also fails client catalog, config catalog, and package README model experience. Branch-only: none. |
| `pnpm run duplication` | fail (44 clones) | fail (44 clones) | Pre-existing. |
| `pnpm run test:coverage` | fail (89 files, 91 tests) | pending in this pass | Coverage run on the branch; main comparison not finished. |
| `pnpm run test:snapshot` | fail (98 tests) | fail (98 tests) | Same failing set; see above. |

### Branch-only typecheck and build failure

Typecheck, lint, build and doc-typecheck fail on the branch with `[@eddym06/traceagent-root] Cannot find entry: ["lib/types/{index,invariant,startup}.js"]`. On `main` the same step succeeds.

The leftover directory `packages/subagent/subagent-dsh-sdk/` holds only the restored frozen `README.zh.md` and `README.i18n.yaml`. The package itself moved to `packages/subagent/subagent-sdk/`. The workspace glob `packages/*/*` in `tsdown.config.ts` matches the leftover directory; it has no `package.json`, so tsdown resolves the root configuration for it. Probe: with that directory moved out of the tree, `node node_modules/tsdown/dist/run.mjs --env.TA_BUILD_FACE host` exits 0 and the directory was moved back. The hygiene constraint `expected a package here` reports the same directory.

## Proposal

1. Owner decision on the frozen translations of the moved package. Either the frozen `README.zh.md` and `README.i18n.yaml` move with the package (an exception to the freeze for path moves), or the package directory keeps its legacy name `subagent-dsh-sdk` and is documented as an exception. Until one of these is chosen, typecheck, lint, build and hygiene stay red on this branch.
2. Make the alias handling for `manifest.dsh` a single explicit resolver, with a one-time deprecation warning and tests that read the legacy key. Add the same for `dsh_session_log` and `dsh_plugin_packages` only after a decision on persisted names, because the session log format is versioned.
3. Decide how to run the snapshot suite on Windows: mark headless and bash-dependent scenarios `posixOnly`, or add a Windows-specific expected set. Do not regenerate fixtures to match Windows output.
4. Fix the doubled drive prefix in the subagent-acp test path joining.
5. Finish the `dsh` sweep. A case-insensitive `tgrep "(?i)dsh"` in the worktree returned 2,391 lines in 761 files, mostly in `packages/`, `snapshots/`, `docs/`, `apps/` and `scripts/`. Frozen files and the exceptions above remain.
6. Smoke test: `pnpm traceagent dev --no-build --no-open` with `CI=true` served the page on `http://127.0.0.1:3080/` (HTTP 200, title `TraceAgent`, screen "Choose workspace", no console errors). An old session in `~/.ta` was not opened.

## Alternatives considered

- Revert the whole branch to `main` and redo the rename in smaller steps. Rejected here because the commits already preserve the work and the rename is partly correct.
- Regenerate snapshot fixtures on Windows. Rejected: the fixtures are recorded session history, and the failures are platform gates, not naming.
- Add a tsdown workspace exclusion for package-less directories. Rejected: it hides a structure violation that hygiene reports on purpose.

## Acceptance criteria

- `pnpm run typecheck`, `lint`, `build` and `hygiene` pass on the branch, or each remaining failure is listed here with a `main` comparison.
- `pnpm run test:snapshot` failure set equals the `main` set, or each difference is explained.
- Every legacy name in the alias table has a test that proves the legacy input still works.
- The sweep returns only the documented exceptions.

## Risks

- The branch still contains about 760 files with legacy names. Some are documentation and frozen files that must not change, so the sweep cannot reach zero.
- Hook runs during commit regenerate `THIRD_PARTY_NOTICES.md` when package sources change. A revert of that frozen file can drift from the generator output and fail the freshness check.
- Commit hooks run lint and notices generation on every commit. Large commit batches took tens of minutes each.
