# Agent Note: Desktop runtime library bundling

Status: implemented

## Problem

The Desktop Host reads about 1,680 module files at launch. When Windows has not cached or scanned them, the launch takes several times longer. `typebox` and `zod` account for about 750 of those files.

## Decision

Desktop packaging merges the ES modules of `typebox` and `zod` with esbuild code splitting before it records the runtime tree. Every public entry keeps its path, so `exports` maps are unchanged.

## Consequences

The Host opens about 770 fewer files. A merged library must export ES modules with one extension, and packaging fails when a listed library does not. Stack traces inside these libraries name merged chunks.

## Alternatives considered

Bundling the whole Host was rejected: the Loader imports plugins by package name and external plugins share those package instances. `pi-ai` imports modules by a path computed from its own location, and `yaml`, `semver`, and OpenTelemetry ship CommonJS, so they stay unmerged.
