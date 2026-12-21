# Agent Note: `web_fetch` saves the source it cuts through `ctx.spillStore`

Status: implemented

## Problem

`PLAN.md` (Fase 1) left tool-owned early spill deferred: `ta-spill-policy` sees only a tool's final text, so text a provider or the tool itself discarded before that point cannot be saved. `web-fetch-http` decodes up to `maxResponseBytes` (5,000,000 by default) and then keeps only the first `maxBodyChars` (100,000) characters; `web_fetch` converts at most `fetchMaxOutputChars` source characters. The rest of a long page was dropped, and the model was told to fetch a narrower URL.

## Decision

- `packages/web/web` adds an optional `WebFetchResult.retainedBody: { content, complete }`: every character the provider decoded, present only when `body.content` keeps a prefix of it. `complete` is false when the byte cap also stopped the read. A consumer may persist it out of context and must not copy it into a model request or a session event.
- `packages/web/web-fetch-http` returns `retainedBody` when its character cap cut the decoded text. It stays unaware of sessions and spill storage.
- `packages/web/tool-web` saves the cut source in `execute` through the optional `ctx.spillStore` (read with `ctx.get()`, as `tool-fs-search` does): the provider's `retainedBody`, or the body itself when it is longer than `fetchMaxOutputChars`. The owner is the calling session and the source label is `fetched source`. The result value gains `spill: { locator, bytes, retrievalHint, complete }`, which is logged with the tool result, so the footer `(Content truncated. The complete fetched <HTML source|text> (<bytes> bytes) is saved at <locator>. <hint>)` is rebuilt on replay. The value never carries `retainedBody`.
- A missing backend, a call with no owning session, or a rejected save keeps the generic footer and logs a warning; the fetch still succeeds.

## Alternatives considered

**Let the provider save through `ctx.spillStore`.** Rejected: the provider would need the calling session and the spill backend, which belong to the tool layer; the web seam stays a retrieval seam.

**Return the whole decoded text in `body.content` and let `ta-spill-policy` spill it.** Rejected: the tool result value is logged, so up to 5 MB per fetch would enter the session log, and the policy would still spill only the rendered text.

**Bash and pwsh streams in the same change.** Deferred: their complete output already lives in the subprocess runtime's spill file in the runtime's execution world; moving it into the session's backend needs a read through that world, which neither shell tool has today.

## Consequences

A model that fetches a long page can read or grep the rest of it from the saved copy instead of guessing a narrower URL. Saved copies are the raw decoded source (HTML stays HTML), not the rendered markdown. A cached repeat in the same session reuses the saved copy. Unit coverage: `packages/web/tool-web/tests/early-spill.spec.ts` and `packages/web/web-fetch-http/tests/fetch-http.spec.ts`.
