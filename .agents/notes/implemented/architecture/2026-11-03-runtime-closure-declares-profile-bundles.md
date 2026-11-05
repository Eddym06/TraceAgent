# Agent Note: The runtime closure declares what the restored app link needs

Status: implemented

## Problem

The Python runtime wheel boots the `sdk` profile by resolving each entry of `dsh.profile.bundles` against the installation anchor first, so an in-box bundle must ship inside the deployed runtime. `@eddym06/traceagent-base` did not, and every keyless installed-wheel scenario stopped at:

```
traceagent: cannot resolve profile bundle "@eddym06/traceagent-base" from the dsh installation or /tmp/dsh-sdk-default-*/home/profiles/sdk
```

Declaring the bundle alone moved the failure one step on:

```
Error: ENOENT: no such file or directory, realpath '.../runtime/node/node_modules/commander/package.json'
```

Both packages are dependencies of `@eddym06/traceagent` (the `apps/cli` package), and that package's own `node_modules` is exactly what the deployed tree cannot supply.

`pnpm deploy --legacy` links workspace packages instead of resolving their dependency graphs, so a package reachable only through such a link never lands in the target. `restoreLegacyHoists` in `scripts/build-exe-for-python-sdk.ts` exists for this: it copies a declared deployment root that the target lacks, but it copies it **without** its nested `node_modules`, so the packages that only `@eddym06/traceagent` pulled stay missing.

## Decision

`python/sdk-runtime/package.json` declares `@eddym06/traceagent-base`, `commander`, and the four workspace peers `verify-runtime-closure` then reports as unreachable — `command-feedback`, `message-feedback`, `session-title-llm`, and `typert-registry`. Everything the restored link needs is now a declared root, so `restoreLegacyHoists` materializes it.

The app bundles (`acp-app`, `headless`, `sdk-app`, `sdk-minimal`, `web-app`) stay undeclared on purpose. Declaring them promotes the whole web and ACP UI graph to deploy roots, and `verify-runtime-closure` then reports every client-only peer below them; the legacy deploy already places them, and no runtime profile needs them resolved from the installation.

## Alternatives considered

**Declare all six profile bundles.** Rejected: it moves 33 unresolved client peers into the gate, and the runtime ships none of those UIs.

**Make `restoreLegacyHoists` copy nested `node_modules`.** Rejected: the runtime intentionally keeps one flat, symlink-free Cordis instance, which nested trees would duplicate.

## Consequences

`verify-runtime-closure` reports a closed graph over 176 workspace packages, the deployed tree carries `commander`, and the restored `traceagent-base` directory has its `cordis.patch.yml` and zero missing dependencies. A future runtime failure of this shape means one more package is reached only through the restored link: declare it as a root rather than deepening the copy.
