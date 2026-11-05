# Agent Note: The web worker registers `stream/promises` and `string_decoder`

Status: implemented

## Problem

`cloudflare pages preview` failed while packing the preview VFS image:

```
vfs image: 2 unresolvable module request(s):
  .../traceagent-web-search-obscura/lib/index.js: "node:stream/promises" — no static module is registered
  .../traceagent-api-session-controller/lib/index.js: "node:string_decoder" — no static module is registered
```

The packer sweeps every module in the image and refuses a `node:` request the worker's static table does not answer, because an unregistered specifier would otherwise resolve to an empty module at boot. Two recently added host modules pulled in builtins the table had never needed: the Obscura installer awaits `pipeline`, and the session controller decodes PTY output with `StringDecoder`.

## Decision

`node/stream/promises` and `node:string_decoder` join `MODULE_PROXIES` and `BUILTINS`. Both delegate to maintained copies instead of reimplementing Node: `stream/promises` republishes readable-stream's own `promises` namespace, and `string_decoder` republishes the `string_decoder` package readable-stream already depends on.

The `string_decoder` module binds its import under a local name rather than re-exporting the specifier. A bare `string_decoder` re-export from a module of that name reads as a self-reference to rolldown and fails `build:lib:host` with `CIRCULAR_REEXPORT`.

## Alternatives considered

**Decode over `TextDecoder`.** Rejected: the worker decodes chunked PTY and HTTP output, so the remainder buffering has to match Node's exactly. Hand-rolling it is the case the dependencies-over-hand-rolling policy exists to avoid.

**Leave the imports in the host modules and keep them out of the image.** Rejected: both modules run inside the worker, so their builtins must resolve there.

## Consequences

The preview image packs again. A host package that starts using a new builtin still fails the pack loudly, which is the intended signal; the fix is one table entry plus its proxy, never a silent fallback.
