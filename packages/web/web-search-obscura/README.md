---
description: "The always-on web search provider for ctx.web: a managed Obscura headless engine on loopback that starts with the process, needs no API key, and serves the model-facing web_search tool."
kind: "package-reference"
---

# @eddym06/traceagent-web-search-obscura

## Summary

With `web-search-obscura`, TraceAgent searches the web through its own engine instead of a paid search API. Loading the plugin starts Obscura, a headless browser engine, bound to `127.0.0.1`, and keeps it alive for the whole TraceAgent process. A search loads a results page through it and returns title, address, and snippet through the `ctx.web` seam, with no API key and no Playwright session. The model-facing `web_search` tool lives in `tool-web`; its name, arguments, and result shape are unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the provider in a composition that already loads the web service. It registers as the `obscura` search provider; the shipped base composition mounts it as the `searchFallbackProvider` behind DeepSeek search. A result that mentions no word of the query is dropped, and a page with only such results counts as a failed engine.

```yaml
- name: '@eddym06/traceagent-web'
  config:
    searchProvider: obscura
    fetchProvider: http
- name: '@eddym06/traceagent-web-search-obscura'
```

| Field | Default | Meaning |
|---|---|---|
| `executablePath` | omitted | Use this Obscura executable instead of the pinned download. A path that does not exist is a startup failure, not a fallback |
| `autoDownload` | `true` | Download the pinned release when no binary is installed. With `false` only `executablePath` or an existing verified install can start |
| `stealth` | `false` | Start `obscura serve --stealth`, a consistent browser fingerprint |
| `engines` | `duckduckgo`, `duckduckgo-lite`, `bing` | Search pages to try, in order. Unknown ids are ignored |
| `readyTimeoutMs` | `30000` | How long a search that arrives before the engine is ready waits for it |
| `pageTimeoutMs` | `20000` | Time budget for one search page |
| `registerFetch` | `false` | Also register an `obscura` fetch provider that returns the JavaScript-rendered text of a page. Off by default so `web-fetch-http` stays the fetcher |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for every accepted field.

### What starts, and when

The plugin starts the engine in the background and never holds plugin start-up. On first use the pinned release (Obscura v0.2.4) is downloaded from the project's GitHub releases, its SHA-256 is compared with a digest compiled into this package, and only then is it unpacked under `~/.ta/bin/obscura/0.2.4/` (`$TA_HOME` is honored). A mismatch deletes the download and extracts nothing. The binary is then started as `obscura serve --port 0` with a random bearer token in `OBSCURA_CDP_TOKEN`; the server publishes the port it bound, and the supervisor checks it answers. If the process dies it is restarted with exponential backoff (500 ms doubling to 30 s, reset after 30 s of stable running). Disposing the plugin, or the TraceAgent process exiting, ends the process and everything under it (`taskkill /T` on Windows).

A search that arrives before the engine is ready waits up to `readyTimeoutMs`, then fails with `WEB_PROVIDER_UNAVAILABLE` and a message that states the engine's state (starting, downloading, failed), the last error, and what to do.

### What a search returns

`sources[]` holds `url`, `title`, and `snippet` for each result, with DuckDuckGo redirect links (`/l/?uddg=`) resolved to the real address and duplicates removed. `content` is omitted. The query is whitespace-normalized and cut to 400 characters, results are capped at 25, each snippet at 500 characters, and a repeated query within five minutes is answered from a small in-memory cache. If DuckDuckGo serves a bot challenge or no results, the next engine page is tried; if every page fails, the error names each engine and what it returned. Nothing is invented.

### Reading a page

`ObscuraWeb.readPage(url)` loads a page with JavaScript and returns its visible text, status, and final URL; it backs the optional fetch provider. The destination must pass the same rule as `web-fetch-http`: `http` or `https` only, no credentials in the URL, at most 2048 characters, and no private, loopback, link-local, or reserved address, checked on the name and on every address it resolves to, and again on the final URL after redirects. Obscura independently refuses private addresses on navigation, so a rebinding race still meets a second check.

### Failures and recovery

Failures throw `WebError`: `WEB_INVALID_REQUEST` for an empty query, `WEB_PROVIDER_UNAVAILABLE` when the engine is not ready in time or is stopped, `WEB_TIMEOUT` and `WEB_PROVIDER_ERROR` for a page that did not load or an engine that served nothing usable, `WEB_INVALID_URL` and `WEB_BLOCKED_URL` from the destination policy, and `WEB_ABORTED` on cancellation.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design philosophy

- **Always on, never blocking.** Start-up must not wait for a 68 MB download or a process launch, so `apply` registers the provider immediately and a supervisor loop prepares the engine behind it. The provider reports `available()` as true, because a search that waits briefly is a better answer than a tool that disappears from the model's list while the engine starts.
- **One trust boundary.** The engine runs on loopback only, behind a per-process random token sent in an `Authorization` header (never in a URL), and receives a scrubbed environment: `PATH`, temp and home variables, locale, and proxy variables, but no API keys. The supervisor refuses a server that reports a non-loopback bind.
- **A pinned binary.** Executing a downloaded program is the sensitive step, so the release version and every platform's SHA-256 are constants in `src/install.ts`, verified before extraction.
- **Parsers pinned by real pages.** The result-page parsers are pure functions over saved pages in `tests/fixtures`, so a change in a search engine's markup shows up as a failing fixture rather than as silently empty searches.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config schema, provider registration, supervisor lifetime |
| [`src/install.ts`](src/install.ts) | Pinned release table; locate, download, verify, and extract the binary |
| [`src/supervisor.ts`](src/supervisor.ts) | Spawn, health check, restart with backoff, process-tree kill, status |
| [`src/cdp.ts`](src/cdp.ts) | Minimal DevTools Protocol client: open a page, navigate, evaluate, close |
| [`src/parse.ts`](src/parse.ts) | DuckDuckGo HTML, DuckDuckGo Lite, and Bing result parsers, link resolution |
| [`src/policy.ts`](src/policy.ts) | Destination policy for page reads |
| [`src/provider.ts`](src/provider.ts) | Search and read orchestration, cache, limits, the two `ctx.web` providers |
| [`scripts/try-search.ts`](scripts/try-search.ts) | Standalone proof without the agent: real download, searches, a page read, clean shutdown |
| — | No runtime invariant companion is published; the package owns no dispatch event to relate one to. |

### Request flow

A search resolves the ready endpoint (waiting if needed), opens a fresh page target on its own DevTools connection, navigates to the engine's results URL, waits for the load event, evaluates `document.documentElement.outerHTML`, closes the page, and parses the markup. Up to three pages run at once; further searches queue.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Web subsystem](../../../docs/subsystems/web.md) — the search request/result vocabulary and error codes.
- [Web package map](../README.md) — the web package family and each role.
- [web](../web/README.md) — the web service this provider registers into.
- [tool-web](../tool-web/README.md) — the model-facing `web_search` tool that renders this provider's sources.
- [web-search-deepseek](../web-search-deepseek/README.md) — the previous API-backed provider, kept in the tree but not mounted.
- [Generated configuration catalog](../../../docs/config-catalog.md) — every accepted config field.

-----

<a id="model-experience"></a>
## Model Experience

### Conversation tool result, indirectly

#### What the model sees

Through `tool-web`, the conversation model sees titles, URLs, and snippets, exactly as with any provider. Failures reach it as the tool's error text: an actionable not-ready message (`Web search is not ready after 30000 ms (state: downloading) ... Retry in a few seconds`), or `Web search found nothing usable (duckduckgo: ...; duckduckgo-lite: ...; bing: ...)` naming each engine. The engine never sees the conversation: only the query string leaves the process, to the search engine.

#### Token effect

None from registration, and no auxiliary model request: a search is a page load, where the previous provider spent a full model turn. Result tokens scale with the returned titles and snippets, bounded by the 25-result and 500-character caps.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Search engines can refuse an automated client.** Verified against live pages: DuckDuckGo HTML and Lite serve results; Brave Search answers with a bot check; Bing answers a "no results" page. Bing is therefore a last-resort page whose parser is covered only by a synthesized fixture. If DuckDuckGo starts challenging, searches fail with an error that says so, rather than returning nothing silently.
- **First use downloads about 68 MB** (Windows x64; similar elsewhere) and needs network access to GitHub. Until it finishes, searches wait and then report the downloading state.
- **Page reading cannot pin the connection address** the way `web-fetch-http` does, because the browser resolves names itself. The pre-navigation check and Obscura's own private-address refusal narrow that window; they do not close a DNS-rebinding race by themselves.
- **No read-only status in Settings yet.** `obscuraStatus()` exposes the state, version, and port to host code; a Settings card is not built.
- **Result quality is that of DuckDuckGo's HTML endpoint:** no answer text, no publication dates.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and undecided directions. It is explicitly non-authoritative.

#### Future: Settings status card and an answer engine

A read-only card showing ready, downloading, or failed with the version and port would make the engine visible to users. A second search backend that returns generated answers could register beside this one.

</details>
