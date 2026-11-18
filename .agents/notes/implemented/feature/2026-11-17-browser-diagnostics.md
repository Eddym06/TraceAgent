# Agent Note: The agent browser answers "what failed?" without a DevTools session

Status: implemented

## Problem

The agent browser could act but not diagnose. When a page misbehaved, the model had three options: take a screenshot, run `browser_eval` with an expression it had to invent, or give up and ask the user. It never saw console output at all (only uncaught page errors, folded into one-line notices), and it could not answer "which request failed", "what did the server return", or "why does this page feel slow".

The obvious answer was an MCP server such as Chrome DevTools, which a deployment can mount today. It costs a second surface for the same verbs (`browser_navigate` beside `mcp__…__navigate_page`), roughly two dozen more tool schemas on every request, and — the deciding factor — it bypasses this package's URL policy and approval gates. Routing between duplicated browser tools at runtime would let the model pick the unguarded path.

## Decision

Three read-only observations join the package, all over bounded per-tab buffers and the existing `act` pipeline:

- **`browser_console`** keeps the last 200 console messages per tab with level, clipped text, page and line; `clear` empties the list so a problem can be reproduced. Uncaught exceptions are recorded as `error` entries with their first stack frame, because Chromium reports them through `pageerror` rather than `consoleAPICalled`.
- **`browser_network`** keeps the last 200 requests per tab with status, method, type, duration and size, `FAILED` for a request that never got a response, and stable numbers. `body` reads one response as text (clipped to 8 kB, textual content types only); `headers` reads its request and response headers.
- **`browser_perf`** reports TTFB, DOMContentLoaded, load, transfer size, FCP, LCP, CLS, total blocking time and long-task count for the current document.

Entries leave the process only when a tool asks for them, so an idle page costs nothing. Credentials never leave at all: secret query values, userinfo, and credential headers (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`) are replaced with `<redacted>` before an entry is stored.

`layout-shift`, `largest-contentful-paint` and `longtask` entries are observer-only in Chromium, so one small init script installs the counters at document start and a later read costs one evaluation. It is registered beside the existing perception and recorder scripts.

The model has to choose these three tools, so their text answers the questions that decide the choice: recording starts when the tab opens (the load it cares about is already on record, and a reproduction would cost a turn), the call needs no approval, `clear` isolates one load, and a client-side route change does not reset the metrics. Each description states what its own tool answers; the choice between them lives in the preset's `Choosing tools` block, which names the three diagnostics as the route for a page that fails or feels slow, and only when they are registered. One line in every other result points at the console while it holds errors or warnings the model has not read, so a failure it did not suspect still reaches it.

Measured with the shipped schemas against `deepseek-chat`, twenty realistic requests ("I clicked Pay now and nothing happened", "which request answers 500", "how slow is this page"), temperature 0: with only the browser tools visible the earlier text picked a diagnostic tool for 19 of 20 and the current text for 20 of 20; with the full 113-tool catalog the counts are 15 of 20 and 17 of 20, and the remaining misses start with a page view that now carries the console notice.

## Alternatives considered

**Mount the DevTools MCP and let the model choose.** Rejected: it duplicates every action verb, adds two dozen schemas, and offers a second navigation path that skips host approval and cloud-metadata refusal.

**Dump a HAR file or a tracing artifact.** Rejected: neither fits the model's context, neither renders in the viewer, and both turn a bounded question into a file the agent must then parse.

**One `browser_diagnose` tool that returns everything.** Rejected: it would return console plus network plus timing on every call, paying for all three when the question is about one, and it hides the stable numbering that makes a body read possible.

**Raw CDP behind a tool.** Shipped separately as a closed allowlist rather than a general escape hatch: see [the handoff and CDP note](2026-11-17-browser-handoff-and-cdp.md).

## Known limits

The buffers hold 200 entries per tab, so a long session drops its oldest traffic and a dropped number stops resolving. A body read survives only while the response is still reachable; navigating away loses it, and binary payloads are refused with a pointer to `browser_screenshot` and `browser_eval`. Metrics describe the current document only: a client-side route change does not reset them. WebSocket frames, request interceptions and per-tab throttling are not covered.

## Consequences

The tool view grows from sixteen to nineteen definitions, a fixed cost on every request from a preset that composes the browser; the prompt prefix shifts once. Each document now runs one more init script, which installs three observers and changes nothing the page can observe. The tool catalog, the catalog spec's name list and the package README's tool table were updated in the same change; the unit spec covers redaction, numbering, formatting, the unread counter and metric reading without a browser, and one real-Chromium case loads a page that logs, fetches a tokenized URL, throws an uncaught exception and fails a request.
