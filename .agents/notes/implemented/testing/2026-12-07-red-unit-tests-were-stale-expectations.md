# Agent Note: The red unit tests were stale expectations, not defects

Status: implemented

## Problem

A Linux run of the unit suite (`pnpm exec vitest run --coverage.enabled=false`) reported 14 failing tests across 9 files out of 25,755, and the same failures blocked the CI `verify` job. A Windows checkout never showed them: `vitest.config.ts` excludes the bash- and process-bound suites there, so the strictest lane only runs off Windows.

## Decision

Each failure was classified by what owns the truth, and only the repo-side causes changed.

Three failures were generated artifacts behind their generators: `docs/design/TOKENS.md`, `tokens/hilo.tokens.json`, and the brand assets (`scripts/brand-assets.lock.json`, `website/public/wordmark.svg`, the desktop icons). The generators are the authority, so the change is their own output, regenerated with `node docs/design/scripts/gen-tokens-doc.mjs`, `node docs/design/scripts/export-dtcg.mjs`, and `pnpm run gen-brand-assets`.

`apps/desktop/tests/macos-signature.spec.ts` pinned `publish: null` for an unsigned Windows build, which was the behavior before GitHub Releases delta updates. `apps/desktop/electron-builder.config.mjs` now gives an unsigned build a GitHub `publish` target by default and omits it only when `TRACEAGENT_DESKTOP_GITHUB_UPDATES=0`, so the spec pins both: the default target and the opt-out.

`scripts/verify-cordis-config.spec.ts` built a fixture from an `ask` preset, and no `ask` preset exists: the shipped modes are `agent`, `manual`, `plan`, and `creator`, and `validateShippedPresetParity` compares `plan` and `creator` against `agent`. The fixture now omits the row in `plan`, its sibling in the checked set, and the function's JSDoc names the shipped modes.

`docs/updater.md` linked `../UPDATE.md`, which the release renamed away; the step now names the current release-notes file and keeps the rename procedure.

One boundary that is not a code defect: `packages/util/native-command/tests/path-opener.spec.ts` and `packages/host/open-in-app/tests/resolver.spec.ts` fail in WSL and pass where the lane actually matters. `path-opener.ts` treats a WSL host as a Windows opener — it reads `WSL_DISTRO_NAME`, `WSL_INTEROP`, and the kernel release — so the Linux opener assertions do not apply there.

## Consequences

- The Linux lane reports 10 failing tests in 6 files, down from 14 in 9; the four repaired files pass in both lanes.
- Generated artifacts now match their generators, so the freshness tests read as gates again rather than as a standing red.
- The desktop spec records the shipped auto-update default, so a future change to the publish target fails here instead of passing silently.
- The stale `ask` fixture had been asserting against a preset that no longer exists, which is how the parity check drifted out of the spec's description.
- `packages/browser/tool-browser/tests/viewer.spec.ts` fails under full-suite load and passes twice in isolation; it is a load-dependent flake, not part of this change.

Known gaps this sweep leaves in place, recorded so they are not mistaken for covered behavior:

- Six `packages/session/session-checkpoint-policy` tests still fail deterministically in the Linux lane. The clearest one, `refuses a directory that does not exist`, resolves with a live handle because the worker's `fs.watch(root, { recursive: true })` does not throw for a missing directory on this host, so the readiness handshake has nothing to reject; the property cases time out waiting for watcher events on `sub/e.txt`.
- `manual` declares neither `tool-browser` nor `tool-next-actions`, which `agent` and `creator` do, and it is outside the parity set, so the gate does not report it.

## Alternatives considered

- **Deleting the failing suites from the lane.** Rejected: the failures carry real signal once separated, and the four repaired files prove it.
- **Changing the generators to match the stale committed files.** Rejected: the generators derive from `traceagent-tokens.css` and the brand sources, which are the authority for those artifacts.
- **Widening the desktop spec to any non-null `publish` target.** Rejected: it would stop pinning which host the build publishes to, and the opt-out assertion would have no partner.
- **Adding `manual` to the parity set.** Rejected here: that turns the gate red on the shipped tree, and whether Manual carries the acting rows is a product decision rather than a test repair.
- **Loosening `path-opener` to accept the WSL branch.** Rejected: the assertions describe the Linux opener, and a WSL host genuinely opens through Windows.
