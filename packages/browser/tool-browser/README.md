---
description: "The model-facing browser_* tools, the shared Chromium service behind them, and the rrweb live view, for users and maintainers composing or debugging an agent that browses the web."
kind: "package-reference"
---

# @eddym06/traceagent-tool-browser

## Summary

Use `tool-browser` to let a model drive Chromium: it opens pages, reads them as a numbered list of actionable elements, acts on those numbers, and gets back only what changed. Vision models can also request numbered or grid-labelled screenshots. The page is recorded with rrweb so the app can mirror and replay it without video. New hosts, form submissions, uploads, and script ask for approval, and cloud metadata addresses are always refused. Chromium must be installed on the host.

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

Mount the service once per process, then list the tool plugin in each agent preset that should browse. The service owns Chromium and the `/_ta/browser` viewer routes; the tool plugin only registers `browser_*` tools over `ctx.browser`, so switching presets never restarts the browser.

### Minimal composition

The web app bundle mounts the service in `packages/bundle/web-app/cordis.patch.yml`; the Agent and Creator presets list the tools.

```yaml
- name: '@eddym06/traceagent-tool-browser/service'
- name: '@eddym06/traceagent-tool-browser'
```

The service needs `webServer` for the viewer routes. The tools need `tools`, `browser`, and `fs` (uploads are confined to the workspace). Each agent session gets its own isolated browser context; a session that makes no `browser_*` call for `idleMinutes` has its context closed, and `browser_close` closes it at once. A subagent is a session of its own, so it browses beside its lead without sharing tabs; its browser closes `subagentIdleMinutes` after it stops working, unless the user is driving it, so its lead can still send it on from the same page. The last pages of a closed browser stay viewable, also after a restart when `recordToDisk` is on.

### The tools

| Tool | Behavior |
|---|---|
| `browser_navigate` | Open a URL, or go back, forward, or reload; returns the indexed page |
| `browser_observe` | Read the page again, scope `viewport` (default) or `page`, or find controls by visible name, hint, role, or value |
| `browser_screenshot` | Image with `marks` (numbered boxes matching the listing), `grid` (lettered columns, numbered rows), or `region` (an enlarged cell or range) |
| `browser_click` | Click, double-click, right-click, or hover, by element number or grid cell |
| `browser_type` | Fill a field, optionally appending, typing key by key, or pressing Enter |
| `browser_press` | Press a key or chord |
| `browser_scroll` | Scroll the page or a scrollable area |
| `browser_select` | Choose an option of a select list |
| `browser_fill_form` | Set several fields in one call (text, select options, checkboxes, radio buttons) without submitting; fields it cannot set are listed and the rest are still filled |
| `browser_extract` | Main content as compact Markdown: headings, lists, tables, links |
| `browser_tabs` | List, open, switch, or close tabs; popups become the active tab |
| `browser_wait` | Wait for a delay, text to appear/disappear, a URL fragment, or an observed element to become visible/hidden |
| `browser_dialog` | Inspect the untrusted message from a page dialog, then accept, dismiss, or answer it |
| `browser_upload` | Attach a workspace file to a file input; always asks for approval |
| `browser_drag` | Drag between two elements or grid cells |
| `browser_eval` | Run one JavaScript expression in the page; registered only with `allowEval`, always asks for approval |
| `browser_console` | Console messages of the current page, by level, including uncaught exceptions with their source line; `clear` isolates one load |
| `browser_network` | Requests with status, type, duration and size; filter, `failedOnly`, and `body` to read one response as text |
| `browser_perf` | Load timings and stability: TTFB, DOMContentLoaded, load, FCP, LCP, CLS, total blocking time |
| `browser_cdp` | One read-only DevTools protocol method (Performance, DOM, CSS, Network body, layout metrics); registered only with `allowCdp`, always asks for approval |
| `browser_close` | Close the session's browser and forget its tabs and cookies |

Actions that change the page return a delta: the elements and text that appeared, the elements whose state changed (value, checked, expanded, selected, disabled), and a count of what disappeared. When more than half of a page's elements are new, or the URL changed, the full listing is returned instead. A result line distinguishes an updated page from no visible change; the model can then wait for a condition or choose another action. If a numbered element was replaced, the tool refreshes it only when one element with the same role, name, and context remains in the same frame; otherwise it returns an error and asks for a new observation. After a click the tool waits for a new document only as long as the target suggests one: up to 1.5 s for a real link or a submit button, 300 ms for any other button, none for other elements, and longer only once a navigation request has actually started.

### Configuration

The tool plugin takes two keys; the service takes the rest. All keys are optional.

| Plugin | Key | Default | Meaning |
|---|---|---|---|
| `tool-browser` | `allowEval` | `false` | Register `browser_eval` |
| `tool-browser` | `allowCdp` | `false` | Register `browser_cdp`, limited to read-only protocol methods |
| `tool-browser` | `maxUploadBytes` | `26214400` | Largest file `browser_upload` hands to a page |
| `tool-browser/service` | `headless` | `true` | Run Chromium without a window; its sound plays on this machine's speakers either way |
| `tool-browser/service` | `executablePath` | auto | Chrome, Chromium, or Edge executable; `TRACEAGENT_BROWSER_EXECUTABLE` is read when unset |
| `tool-browser/service` | `viewportWidth`, `viewportHeight` | `1280`, `800` | Viewport in CSS pixels; both must be set |
| `tool-browser/service` | `idleMinutes` | `10` | Close a session's browser after this long without a call |
| `tool-browser/service` | `subagentIdleMinutes` | `2` | Close a subagent's browser this long after the subagent stops working |
| `tool-browser/service` | `paceMs` | `260` | How long the visible cursor glides before a click; the action waits for it only while a live view is open on the tab |
| `tool-browser/service` | `maskAllInputs` | `false` | Blank every typed character in the recording; passwords are always blanked |
| `tool-browser/service` | `allowedHosts`, `blockedHosts` | empty | Host allow list (with subdomains) and extra refused hosts |
| `tool-browser/service` | `allowFileUrls` | `false` | Allow `file:` URLs |
| `tool-browser/service` | `recordToDisk` | on | Append each tab's events to `<TA home>/browser/rec/<tab>.ndjson`, up to 200 MiB per tab |
| `tool-browser/service` | `persistentProfile` | `false` | Keep cookies and logins in `<TA home>/browser/profile`; one agent session holds it at a time, and the others start from a copy of its logins and save nothing |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields.

### Policy and approval

`localhost`, loopback addresses, and `*.localhost` are always reachable, because testing the user's own app is the main use. `169.254.169.254`, `metadata.google.internal`, `metadata.goog`, and `100.100.100.200` are refused even when an allow list would admit them, as are `chrome:`, `devtools:`, `view-source:`, and similar schemes. Subresource requests from a page are checked by the same rules.

Reading a page never asks. The session's approval policy decides these calls: opening a host the session has not loaded, clicking or typing into a control that sends a form, pressing Enter in a password field, `browser_upload`, and `browser_eval`. Approval is skipped under the `danger-full-access` sandbox mode. It is also skipped in a subagent whose questions would reach nobody (approval policy `never`) while the agent at the top of its chain has that mode: the lead chose to have it browse, and the subagent's narrower access still restricts its files and commands. A subagent whose policy is `ask`, as in Manual mode, asks the user. The approval reason never includes text typed into a field.

Page text reaches the model as untrusted data. The tool descriptions say so, and a page cannot grant itself tools or approvals.

### Live view and recording

Each tab's rrweb stream is kept in a bounded log (24 MiB in memory; the log is cut back to the newest full snapshot when over budget). The viewer routes under `/_ta/browser/s/<session>/` serve the player page, a long-polled `events` stream, `history`, and `status`; `/_ta/browser/open` lists the sessions with an open browser. Requests must arrive with a `Host` header that names `localhost` or an address, which blocks DNS rebinding. Passwords are masked in the recording; elements with class `ta-private` or `rr-block` are dropped from it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Perception is the core idea. A page script distills each frame into an ordered list of headings, text, and actionable elements, discarding hidden and covered nodes. The host merges frames, gives each element a number that stays stable while the element stays on the page, and remembers a fingerprint of each element and text line per tab. The next view is compared with that memory, so an action reports a delta.

Screenshots add two coordinate systems for models that see pixels: numbered boxes that reuse the listing's numbers, and a grid of about 160 px cells addressed as `C4` that also works on canvases.

The service holds one shared Chromium process and one context per agent session. Every context gets the rrweb recorder as an init script; events leave the page through a Playwright binding into a per-tab log.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Tool plugin, `Config`, the approval hook on `tools/pre-execute` |
| [`src/service.ts`](src/service.ts) | `ctx.browser`: manager, live surface, viewer routes |
| [`src/session.ts`](src/session.ts) | Chromium launch, per-session contexts, tabs, dialogs, downloads |
| [`src/tools.ts`](src/tools.ts) | The `browser_*` definitions and executors |
| [`src/observe.ts`](src/observe.ts) | Frame merge, listing renderer, memory and delta |
| [`src/grid.ts`](src/grid.ts) | Cell names and pixel regions |
| [`src/recorder.ts`](src/recorder.ts) | rrweb init script and the per-tab log |
| [`src/viewer.ts`](src/viewer.ts), [`src/viewer-page.ts`](src/viewer-page.ts) | Viewer routes and the player page |
| [`src/policy.ts`](src/policy.ts), [`src/approval.ts`](src/approval.ts) | Reachability rules and approval review |
| [`src/presentation.ts`](src/presentation.ts) | Cards for `browser_*` calls and results |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-sidebar-browser](../../client/ui-sidebar-browser/README.md) — the Browser tab that embeds the viewer and draws the tool rows.
- [Agentic browser Agent Note](../../../.agents/notes/proposed/feature/2026-09-29-agentic-browser.md) — why the perception, screenshots, recording, and viewer are built this way.
- [tool-fs](../../fs/tool-fs/README.md) — the filesystem tools whose workspace confinement `browser_upload` follows.

-----

<a id="model-experience"></a>
## Model Experience

### Tool descriptions

#### What the model sees

Each `browser_*` tool is registered with the description and argument descriptions in `src/tools.ts`, for example `browser_click` takes `id` (an element number) or `cell` (a grid cell such as `C4`). `browser_eval` appears only with `allowEval`. There is no system prompt section; the descriptions carry the guidance, including that page text is untrusted data. The preset's `Choosing tools` block names `browser_console`, `browser_network` and `browser_perf` as the route for a page that fails or feels slow, and only when those tools are registered.

#### Token effect

The definitions are a fixed cost on every request in the tool view; nineteen tools cost more than one, so a preset that never browses should omit the plugin.

#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registering the tools or restricting them for one agent changes the prefix from the first differing definition.

### Page listing

#### What the model sees

A page is a header (`Title`, `URL`, viewport, scroll position, tab count, and a warning when a dialog is open) followed by lines such as `[12] textbox "Search" = "abc"` or `[7] link "Docs" → /docs`, with headings and text between them. Elements below the fold are summarised as `↓ 3 more interactive elements below; headings: "Pricing"`. `scope: "viewport"` lists what is on screen and `scope: "page"` lists everything, both capped by `max_chars` (14,000 by default).

#### Token effect

A full listing is the largest text this package produces and stays in history until compaction. Later actions on the same page return deltas instead, which is the main saving.

#### KV Cache effect

Append-only; each result follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Action results

#### What the model sees

After an action, the model sees whether the page changed and a delta: `New on screen (2):` with starred lines, `Changed (1):` with the new state of elements already listed (`[4] checkbox "Accept terms" [checked]`), `New text:`, and `Gone: 3 elements ("Email")`, or an explicit no-change result. A state change is reported only for an element whose role, name and context occur once on the page, so a list of identical rows never floods it. If a JavaScript dialog appears, the action returns its untrusted message without dismissing it; the model chooses `browser_dialog` with `accept`, `dismiss`, or a prompt answer before continuing. `browser_wait` can wait on text, URL, or an observed element instead of guessing a fixed delay. The viewer timeline reports working, waiting for a decision, done, unchanged, and failed states.

#### Token effect

Deltas are a few lines. A navigation, or a change of more than half of the elements, returns the full listing.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Screenshot results

#### What the model sees

`browser_screenshot` returns a native image block, with element boxes numbered like the listing (`marks`), a lettered grid (`grid`), or an enlarged `region`. It requires a model that accepts images.

#### Token effect

The image is billed on every later request until compaction; prefer `browser_observe` or `browser_extract` when text is enough.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Diagnostics

#### What the model sees

`browser_console` lists numbered messages oldest first, such as `12. [error] cart validation failed (http://127.0.0.1:4173/checkout:9)`; an uncaught exception arrives as `[error] Uncaught TypeError: x is not a function http://…/app.js:3:11`. `browser_network` lists `14. 500 POST fetch 812ms 96B https://…/api/order?token=<redacted>`, writes `FAILED` for a request that never got a response and `pending` while one is in flight, and reads one numbered request when given `body` or `headers`. `browser_perf` prints `Load:`, `Paint:` and `Stability:` lines for the current document. Until the console is read, every other call appends one notice naming how many errors and warnings are logged, so a failure the model did not suspect becomes visible without a search.

#### Token effect

One listing is at most 50 requests or 100 console messages; the notice is one line per result and stops once the console is read.

#### KV Cache effect

Append-only; a reread after more traffic carries new numbers and lines, so it adds to history rather than reusing an earlier result.

### Tool errors

#### What the model sees

Failures are `Error: <message>` with a recovery hint, for example `169.254.169.254 is blocked by policy`, a cell outside the board, or `No Chromium-based browser could be started` when no browser is installed. A denied approval is reported as a rejection of that call.

#### Token effect

Only a failing call adds these retained tokens.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>
- **Chromium only, from the host** — the package launches an installed Chrome, Chromium, or Edge (or `executablePath`); it does not download one. Firefox and WebKit are not supported.
- **Per-process browser** — all sessions share one Chromium process, isolated by context; there is no sandboxed or remote browser provider.
- **Live view can be driven, one holder at a time** - clicking in the viewer takes control for 20 seconds at a time and the agent's calls wait; the agent learns what the user did on its next call, but the record is a summary, not a replay of their keystrokes.
- **Recording is DOM-only** — canvas, WebGL, and video content is not captured, so replay shows those areas blank; cross-origin iframes are recorded only where rrweb can reach them.
- **Sound stays on the host** — pages sound on the speakers of the machine that runs the browser, not on a remote viewer such as a paired phone. The viewer's sound button silences the main frame; audio inside embedded frames keeps playing.
- **Persistent profile has one writer** — with `persistentProfile`, one agent session holds the profile; a login made in another session's copy is lost when that browser closes. The copy runs in a second Chromium process.
- **Recordings are not pruned** — each session's files under `<TA home>/browser` stay until that session opens a browser again.
- **Perception limits** - at most six iframes, three levels deep, are merged into the listing; closed shadow roots are invisible to the page script.
- **Diagnostics keep the last 200 entries per tab** - console messages and requests drop their oldest entries, and a request number that was dropped no longer resolves.
- **A body read is text-only and short-lived** - only textual content types are returned, clipped to 8 kB, and only while the response is still reachable; navigating away loses it. Binary payloads point at `browser_screenshot` and `browser_eval`.
- **Metrics are per document** - paint and stability numbers cover the current document since it started loading; a client-side route change does not reset them, and a page loaded before this plugin reported no navigation entry.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The real-Chromium suites (`tests/browser.spec.ts`, `tests/viewer.spec.ts`) need a browser; point `TRACEAGENT_BROWSER_EXECUTABLE` at one when Playwright's own download is unavailable. Perception, recording, and grid logic are unit-tested without a browser.

</details>

**Runtime invariant:** No companion is published. The tab log, the perception memory, and the approval review are each written and read by one owner, so there is no independent second observation to compare.
