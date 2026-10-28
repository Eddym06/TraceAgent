# Agent Note: A gate rejects compiler output that lands beside its source

Status: implemented

## Problem

`packages/*/*/src` and `vendor/*/src` accumulated 598 emitted files (`*.js`, `*.js.map`, `*.d.ts`, `*.d.ts.map`) beside their own `.ts` sources. `.gitignore` already covers the first three patterns with the comment "tsc emit that lands beside sources when a project reference is missing", so the `.js` copies stayed invisible, but `*.d.ts` was never ignored: 134 declarations showed up as untracked files, the linter's type-aware rules read them instead of the near-identical sources, and a delete/recreate cycle changed what `import` resolved to without a source edit to blame.

The residue is not reproducible from the documented commands: `pnpm run build` (exit 0) and `tsc -b packages/session/workspace-checkpoint-store --force` both wrote only to the declared `outDir: lib/types` on a clean tree. That is exactly why the leak needs a barrier rather than a repair: any ad-hoc `tsc` invocation that loses the leaf `outDir` recreates it, and nothing complained.

## Decision

`scripts/verify-src-emit.ts` walks every `packages/<group>/<pkg>/src`, `vendor/<pkg>/src`, and `native/**/src` and fails when an emitted file sits beside a `.ts` or `.tsx` of the same stem. Two tracked declarations in `src` (`use-sync-external-store.d.ts`, `pdf/asset-imports.d.ts`) are sources with no matching `.ts`, so they stay allowed: the rule is "shadows a source", not "has an emitted extension".

The verifier runs in the `hygiene` gate list and in `ciSharedStaticGates`, so pre-push and CI both refuse a tree that carries the residue, and `pnpm run verify-src-emit` gives the exact list to delete.

## Consequences

- A stray emit is now a failing gate naming the files, instead of an invisible lint input.
- The cleanup is mechanical: 598 files removed, none of them tracked, no source edited.
- The `native/` scan uses a deeper walk than the package scan because its packages nest under `native/system/packages/<name>/src`.

## Alternatives considered

- **Ignore `*.d.ts` too.** It would hide the leak that the four-extension rule exists to catch, and the declarations would keep shadowing sources for the type program.
- **Recreate the failing command.** No documented command reproduces it, so there is no command to fix; a candidate fix would be a guess.
