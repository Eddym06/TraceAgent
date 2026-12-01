# Agent Note: The launcher enforces the Node.js floor before its dispatch guard

Status: implemented

## Problem

`apps/cli/src/bin.ts` wrapped its whole dispatch in `if (import.meta.main)`. That property does not exist below Node.js 22.18, so on an older runtime the guard read as `false` and the process exited 0 having done nothing: `traceagent web` never started a server, and every gate script guarded the same way reported success without running. The failure is silent and looks like a green run.

Windows ships Node.js 22.17 as its default install, which is this exact case, and the advertised floor is `^22.19.0 || >=24.0.0` ([engine floor](2026-07-06-node-engine-floor.md)). `install.mjs` read `engines.node` only to print it: it compared hardcoded major/minor numbers instead, so the installer accepted a declared range it never tested, and its one-line rejection was English only.

## Decision

`apps/cli/src/node-version.ts` owns the floor check. It parses `engines.node` (`||`-separated union of whitespace-separated comparators, `^` with semver's below-1.0.0 rule, an unknown comparator or empty range throwing), compares it with `process.versions.node`, and renders a three-line rejection — detected version, required range, where to install Node.js 24 — in English or Spanish. `bin.ts` runs it before the `import.meta.main` guard, so an unsupported runtime prints that text to stderr and exits 1 instead of exiting 0 silently.

`apps/cli/package.json` declares `engines.node`, so the published manifest carries the range the bin checks; `readManifest()` throws when the field is missing rather than skipping the check. The launcher's static imports are limited to `node:fs`, `node:url`, `args.ts`, and this check, and `@eddym06/traceagent-app-boot` loads inside the profile branch, so no product module can fail before the floor check runs.

`install.mjs` mirrors the parser and the renderer, because it runs before any dependency or build exists and cannot import the TypeScript module. `apps/cli/tests/node-version.spec.ts` runs both paths under a `--import` module that rewrites `process.versions.node` to `22.17.0` and compares the rendered text in both languages with the launcher's own, so a drift on either side fails the suite.

`prefersSpanish` moved from `dev.ts` to `apps/cli/src/language.ts`, so `dev` and the floor check share one rule for the reader's language.

## Consequences

- An unsupported runtime now fails loudly and nonzero in both the published bin and the installer checkout, with the same text.
- The floor has two declarations to move together — root `package.json` for the workspace and `apps/cli/package.json` for the published bin — and the spec reads the latter, so a mismatch surfaces as a test failure.
- The check adds one small module to every CLI start and no runtime dependency; `install.mjs` keeps a copy of roughly forty lines instead of gaining one.
- A published manifest without `engines.node` fails the launcher instead of starting unverified.

## Alternatives considered

- **A `preinstall`/`preflight` npm script.** Rejected: nothing runs it when the bin is invoked, and the failure it must prevent happens inside the bin.
- **Having one file hold the check for both consumers.** Rejected: `install.mjs` must run before `pnpm install` and before any build, so it cannot import a TypeScript module or a bundled artifact; the spec, not a shared import, is what keeps the two copies identical.
- **Adding `semver` for the comparison.** Rejected: `apps/cli` would gain a runtime dependency for one comparison, and the installer would still need a dependency-free copy of the same logic.
- **Bumping the floor or documenting Windows 22.17 only.** Rejected: 22.17 is below the range the dependencies already require, and documentation does not stop a silent exit 0.
- **Throwing from the guard instead of printing.** Rejected: a stack trace does not say which version was found, which is required, or where to install it.
