# Agent Note: Release commands that echo their output resolve the Windows shim

Status: implemented

## Problem

`scripts/release/process.ts` launches `npm` and `pnpm` for the release steps. On Windows those names are `.cmd` shims, and `spawnSync` cannot execute them without `shell: true`. `attempt()` resolved the shim (`${command}.cmd` plus `shell`) and every caller that captures output used it, so `npm view`, `git`, and `tar` invocations worked.

`attemptEchoed()` did not: it called `spawnSync(command, args, { stdio: ['inherit', 'pipe', 'pipe'] })` directly. `attemptEchoed` is what `publish.ts` uses for `npm publish`, so on a Windows checkout the publish step failed to start the command at all, while the registry reads around it succeeded — a failure that reads like a broken token rather than a missing shim.

## Decision

One private `runSyncCommand(command, args, options, stdio?)` owns the shim resolution and the spawn, and both `attempt` and `attemptEchoed` call it; `attemptEchoed` passes `['inherit', 'pipe', 'pipe']` so the child's stdout still streams to the terminal while the caller keeps the captured copy.

`native/system/scripts/bump-release.mjs` carried both defects in its own form: `packageFiles()` returned `path.join` results, whose backslashes failed the `packages/` prefix filter that reads the current published version, and its `run()` spawned `pnpm` without a shim. Manifest paths there stay slash-separated now, and `pnpm`/`npm` resolve through their `.cmd` shim with a shell on Windows.

## Consequences

- `npm publish` runs from a Windows checkout, which is how the `traceagent` and `vendor` families were published on 2026-12-07.
- The native bump runs from a Windows checkout, which is how `node-addon-system` 0.1.3 was cut there.
- Both helpers now share one resolution rule, so a future release step cannot pick the non-shim path by choosing the echoing variant.
- The shim path passes `shell: true`, so arguments are concatenated rather than escaped; the release scripts only pass literal flags, versions, and paths they generate, and the deprecation warning Node prints for that combination is expected on Windows.

## Alternatives considered

- **Using `spawnSync` with `shell: true` everywhere.** Rejected: it would change the POSIX behavior that already works and would concatenate arguments on platforms that do not need a shell.
- **Calling `attempt` and echoing its output after the fact.** Rejected: the publish step must stream progress for a run that spends minutes per package, and buffering the output would hide it until each publish finished.
- **Requiring the release steps to run only on POSIX.** Rejected: the Windows checkout is a supported place to build and publish from, and the two families were published from one.
