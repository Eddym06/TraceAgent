# Agent Note: The packed-install check keeps optional dependencies

Status: implemented

## Problem

`release:verify-packed-install` installed the packed tarballs with `--omit=optional`. That was safe while the only optional dependencies in the graph were the private Landlock platform packages, which need a musl build per architecture.

`@ast-grep/cli` ships its native binary as an optional dependency for each platform, and its postinstall aborts when the binary is absent. Once `tool-ast-grep` depended on that CLI, the consumer install failed with `Failed to locate @ast-grep/cli native binary`, so the `Pack npm tarballs` job never reached the entry's `--version` check.

## Decision

The check installs with optional dependencies enabled. npm skips an optional dependency it cannot fetch, so the private Landlock platform packages stay out of the consumer — which is the property the check exists to prove — while a published tool's platform binary installs.

## Alternatives considered

**Name the host platform's `@ast-grep/cli-*` package as a plain dependency of the throwaway consumer.** Rejected: it teaches a generic release script about one third-party package, and the next tool that ships a platform binary would hit the same wall.

**Keep `--omit=optional` and keep ast-grep out of the packed graph.** Rejected: it removes a shipped dependency from the verification instead of fixing the verification.

## Consequences

The check now relies on npm tolerating optional dependencies that are absent from the registry, which it does: an optional dependency that fails to resolve is skipped, not fatal. A private optional package that also resolves publicly under the same name would install into the throwaway consumer; the check measures that the entry starts, so the risk is confined to the verification.
