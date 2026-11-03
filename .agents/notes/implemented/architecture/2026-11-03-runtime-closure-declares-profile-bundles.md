# Agent Note: The runtime closure declares the base profile bundle

Status: implemented

## Problem

The Python runtime wheel boots the `sdk` profile by resolving each entry of `dsh.profile.bundles` against the installation anchor first, so an in-box bundle must ship inside the deployed runtime. `@eddym06/traceagent-base` did not, and every keyless installed-wheel scenario stopped at:

```
traceagent: cannot resolve profile bundle "@eddym06/traceagent-base" from the dsh installation or /tmp/dsh-sdk-default-*/home/profiles/sdk
```

The five app bundles (`acp-app`, `headless`, `sdk-app`, `sdk-minimal`, `web-app`) did land in the deployed tree, which hid the gap.

`python/sdk-runtime/package.json` lists the packages the runtime distributes, and `pnpm deploy --legacy` is what materializes them into `runtime/node`. That deploy does not reliably reproduce a workspace package's dependency graph: consecutive runs against the same checkout produced different sets of `@eddym06/*` directories, and neither contained `traceagent-base` even after it was declared.

## Decision

`python/sdk-runtime/package.json` declares `@eddym06/traceagent-base` plus the four workspace peers `verify-runtime-closure` then reports as unreachable — `command-feedback`, `message-feedback`, `session-title-llm`, and `typert-registry`. `restoreLegacyHoists` in `scripts/build-exe-for-python-sdk.ts` restores any declared dependency the legacy deploy omits, which turns a nondeterministic deploy into a fixed payload.

The app bundles stay undeclared on purpose. Declaring them promotes the whole web and ACP UI graph to deploy roots, and `verify-runtime-closure` then reports every client-only peer below them; the legacy deploy already places them, and no runtime profile needs them resolved from the installation.

## Alternatives considered

**Declare all six profile bundles.** Rejected: it moves 33 unresolved client peers into the gate, and the runtime ships none of those UIs.

**Rely on `@eddym06/traceagent` depending on the bundles.** Rejected: that is exactly the edge the legacy deploy drops. Nothing in the deployed tree records the dependency, so the omission is invisible until a profile loads.

**Teach `verify-runtime-closure` about `PROFILE_TEMPLATES` bundles.** Deferred: it would need to import the profile table into a repository script and carry its own tests. The explicit manifest entry is the same fact, stated once, in the file whose purpose is to state it.

## Consequences

`verify-runtime-closure` reports a closed graph over 176 workspace packages, and the restored `traceagent-base` directory carries its `cordis.patch.yml` with zero missing dependencies. Adding a profile bundle later means adding it and whatever peers the gate names to `python/sdk-runtime/package.json`.
