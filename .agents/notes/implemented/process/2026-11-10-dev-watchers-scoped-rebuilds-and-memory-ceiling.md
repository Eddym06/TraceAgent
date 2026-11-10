# Agent Note: Client watchers rebuild scoped packages under a memory ceiling

Status: implemented

## Problem

A long `traceagent dev` session ended in an operating-system OOM. The client watcher process (`scripts/dev-web.ts`), not the server, reached 3.2 GB and kept growing; Windows started killing processes, the supervisor ended the whole dev loop, and a concurrent pre-push `typecheck` failed with the same allocation error.

The cause was how the watcher was built, not what it rebuilt: `watchClientPlugins` started tsdown in workspace watch mode over 69 package directories. That keeps **one bundler context per package alive for the whole session** — every module graph, resolver cache, and plugin state — plus a long-lived `tsc -b --watch` over the whole client program and a `vite build --watch` over ~2.4k modules. Watch mode is designed never to release its caches, so the resident set only grew. The same design also meant every save was handled by a live workspace watcher that had no notion of "only this package changed".

## Decision

`watchClientPlugins` now does an initial one-shot build and then polls package sources:

- It records the newest source modification per package (skipping `node_modules`, `lib`, `dist`, `.git`).
- Every polling interval (500 ms by default) it rebuilds **only the packages whose sources changed**, in one `build({ workspace: changed })` call.
- The build's bundler state is released between edits instead of living for the session.

Because the client preset bundles each package from its own `src`, a change inside a package rebuilds that package and nothing else; a workspace dependency is a separate browser bundle, so it does not need re-inlining. `tsc -b --watch` and `vite build --watch` keep their existing roles.

A memory ceiling makes the failure recoverable instead of fatal:

- Default 2048 MB, configurable with `--max-rss=<mb>` or `DSH_DEV_MAX_RSS_MB`.
- The watcher samples RSS every 5 s; above the ceiling it stops its child stages and exits with code 75.
- `traceagent dev` treats 75 as "restart the watcher with a clean heap", up to three times per session, and only then ends the loop.

## Alternatives considered

**Keep the workspace watch and only add the ceiling.** The restart would reset memory, but the watcher would climb back to the ceiling on the same schedule, losing the workspace watcher's incremental state each time without fixing the growth.

**Raise the Node heap (`--max-old-space-size`).** The memory is not only JavaScript-heap objects: resolvers, native buffers, and rolldown state sit outside the old space, and an actual OOM abort is not recoverable. A ceiling the process checks itself is the only signal the supervisor can act on.

**Batch all 69 packages into one watch but fewer contexts.** Still one context per package; the contexts are the cost.

**Rebuild the whole workspace on every save, as a one-shot.** Correct but wasteful; the user asked for the affected packages only.

## Consequences

- A save rebuilds only the packages it touched, and the process sheds that memory when the build finishes.
- The first build is a one-shot workspace build; a scoped rebuild is debounced by the polling interval, so two quick saves can collapse into one batch.
- A memory-ceiling restart drops in-process caches but not artifacts: the next poll sees nothing changed and the page keeps the bundles it already has.
- Editing a loader-delivered plugin rebuilds that bundle only; plugins load each other at runtime. Editing a library the compile shell links is picked up by vite's own watch, which rebuilds the shell dist.
- Polling costs one stat pass per interval; it stays cheap because build output and dependencies are skipped.
