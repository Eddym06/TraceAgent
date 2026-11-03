# Agent Note: The runtime closure declares every profile bundle

Status: implemented

## Problem

The Python runtime wheel boots the `sdk` profile by resolving each entry of `dsh.profile.bundles` against the installation anchor first, so an in-box bundle must ship inside the deployed runtime. `@eddym06/traceagent-base` did not, and every keyless installed-wheel scenario stopped at:

```
traceagent: cannot resolve profile bundle "@eddym06/traceagent-base" from the dsh installation or /tmp/dsh-sdk-default-*/home/profiles/sdk
```

The five app bundles (`acp-app`, `headless`, `sdk-app`, `sdk-minimal`, `web-app`) did land in the deployed tree, which hid the gap.

`python/sdk-runtime/package.json` lists the packages the runtime distributes, and `pnpm deploy --legacy` is what materializes them into `runtime/node`. That deploy does not reliably reproduce a workspace package's dependency graph: two consecutive runs against the same checkout produced different sets of `@eddym06/*` directories, and neither contained `traceagent-base` even after it was declared.

## Decision

`python/sdk-runtime/package.json` lists all six profile bundles from `PROFILE_TEMPLATES` explicitly. `restoreLegacyHoists` in `scripts/build-exe-for-python-sdk.ts` then restores any declared dependency the legacy deploy omits, which turns a nondeterministic deploy into a fixed payload.

## Alternatives considered

**Rely on `@eddym06/traceagent` depending on the bundles.** Rejected: that is exactly the edge the legacy deploy drops. Nothing in the deployed tree records the dependency, so the omission is invisible until a profile loads.

**Teach `verify-runtime-closure` about `PROFILE_TEMPLATES` bundles.** Deferred: it would need to import the profile table into a repository script and carry its own tests. The explicit manifest entries are the same fact stated once, in the file whose purpose is to state it.

## Consequences

Every bundle a shipped profile names is present at the deploy root, so `restoreLegacyHoists` fails loudly instead of letting a profile load fail at run time. Adding a profile bundle now means adding it to `python/sdk-runtime/package.json`; the 99 dependencies of `traceagent-base` were already in the deployed tree, so restoring the package alone closes the graph.
