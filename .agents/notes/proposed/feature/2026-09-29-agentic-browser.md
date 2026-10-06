# Agent Note: Agentic browser: indexed perception, coarse-to-fine vision, and a DOM-stream live view

Status: proposed

## Problem

A model that browses through a general tool such as `web_fetch` or a shell running a headless browser sees either a whole page as text (thousands of tokens per step, most of it navigation and markup) or a screenshot it has to click by guessing pixels. Every step repeats the same page, so the cost of a ten-step task is ten pages. The user, meanwhile, cannot see what the agent is doing until the task ends, and a video of the session would be large, opaque to search, and unable to hide a typed password.

The browser feature has to give a model an addressable, cheap-to-repeat view of a page, let a vision model act where nothing is addressable, keep the user able to watch and replay the session, and hold the line on what the agent may reach and what the recording may contain.

## Proposal

`tool-browser` registers fifteen `browser_*` tools over one shared Chromium service; `ui-sidebar-browser` adds the Browser tab that mirrors the session. The decisions below are the ones a maintainer may want to revisit.

### Indexed perception with deltas

A page script distills each frame into headings, text, and actionable elements, dropping hidden and covered nodes and giving each actionable element a number (`[12] textbox "Search"`). Numbers stay stable while the element stays on the page (frames are numbered in strides of 1000). The host keeps, per tab, a fingerprint of every element and text line it showed. An action then reports only what is new, what is gone, and new visible text; a navigation, or a page where more than half of the elements are new, gets the full listing.

The model acts by number, so it never writes selectors or coordinates for anything the listing shows, and repeated steps on one page cost a few lines instead of the page.

### Set-of-Marks plus a lettered grid for vision

`browser_screenshot` draws numbered boxes that reuse the listing's numbers (Set-of-Marks), so a vision model can point at what it sees using the same handles as the text. A `grid` option overlays lettered columns and numbered rows of about 160 px (`C4`), and `region` returns an enlarged cell or range. Clicks and drags accept a cell, with fractional offsets, wherever nothing is numbered: canvases, maps, custom widgets. Coarse-to-fine reading (look, zoom a region, then click a cell) needs no pixel arithmetic from the model.

### rrweb DOM stream instead of video

The page runs rrweb's recorder in every frame. Events leave through a Playwright binding into a bounded per-tab log (24 MiB in memory, trimmed to the newest full snapshot; optionally appended to disk up to 200 MiB per tab). The viewer pulls that log by long-poll to mirror the live page, and reads the retained history for replay. Harness annotations (action labels, navigations) travel in the same stream as custom events, which fills the timeline.

Because the stream is a DOM record, passwords are masked at the source (`maskInputOptions.password`), `maskAllInputs` can blank every typed character, and elements marked `ta-private` or `rr-block` never leave the page. A video cannot do any of that after the fact.

### A viewer that runs with `allow-same-origin`

The Browser tab embeds `/_ta/browser/s/<session>/viewer` in an iframe with `sandbox="allow-scripts allow-same-origin"`, and the route answers with a CSP that repeats `sandbox allow-scripts allow-same-origin`, `default-src 'none'`, `connect-src 'self'`, and no forms, popups, or navigation. rrweb's `Replayer` builds the replayed page inside a child iframe and writes into that iframe's document from the viewer's script; a sandboxed child without `allow-same-origin` makes that write impossible, so the viewer has to be same-origin with what it creates.

This is safe for a specific reason: the two documents involved are not the recorded page. The viewer is first-party HTML and script served by the app. The replayed page lives in the Replayer's child iframe, which rrweb creates with `sandbox="allow-same-origin"` and no `allow-scripts`, so nothing recorded can execute; the recorder also slims `<script>` and related nodes out of the stream. The viewer routes are GET-only and refuse a `Host` header that is a domain name, which closes DNS rebinding from a hostile page the agent visited. What the arrangement does not protect against is a bug in the viewer's own code, which is why the CSP denies every fetch except to its own origin.

### A readable, watch-only browser surface

The Browser tab presents the agent's current page, action, and history in one view. The selected tab is distinct from the agent's active tab: a person can inspect another tab without taking control, then return with Follow agent. Fit starts at the available width, while viewer-only zoom makes a full desktop page readable in a narrow sidebar without changing the agent's viewport. Replay and timeline selection show recorded moments; short transitions emphasize real action and connection changes, and reduced-motion preferences suppress decorative animation.

The viewer keeps the page and activity list visible together on wide screens. We chose an inspectable mirror over interactive browsing in the replayed DOM: allowing clicks there to control the agent would blur who made a decision, and rrweb's script-free replay cannot safely act as the original site.

### `useVirtualDom: false`

The viewer constructs the `Replayer` with `useVirtualDom: false`. With rrweb's virtual DOM enabled, incremental mutations arriving in live mode did not reach the mirrored page when the viewer was built, so the mirror did not follow the page. Turning it off applies mutations directly to the replay DOM. The cost is that replay does not use rrweb's virtual-tree diffing; the effect on very large recorded pages is not measured.

### Reachability and approval

`localhost` and loopback are always allowed, since testing the user's own app is the main use. Cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`, `metadata.goog`, `100.100.100.200`) and browser-internal schemes are refused even when an allow list would admit them. Approval, through the session's own policy, is requested for a host the session has not yet loaded, a click or Enter that sends a form, `browser_upload`, and `browser_eval` (registered only with `allowEval`). The approval reason and the transcript rows never include typed text.

## Alternatives considered

**Whole-page text or accessibility tree every step.** Rejected because the cost repeats per step and the model must re-find its place in a page it has already read. Indexed lines with deltas keep the addressing and drop the repetition.

**Screenshots only, with pixel coordinates.** Rejected because models place clicks poorly on dense pages and because a screenshot is billed on every later request. Set-of-Marks removes the coordinate step for what is marked; the grid covers what is not.

**Set-of-Marks without a grid.** Rejected because canvases, maps, and custom widgets have no element to mark, and a design that fails there sends the model back to raw pixels.

**Grid only.** Rejected because most steps have a real element to name, and naming it by number is cheaper and more exact than by cell.

**Screen recording (video or a screencast stream).** Rejected because the size is high, passwords and private regions cannot be removed after capture, and the result is opaque: no timeline of actions, no text to search. rrweb gives all of those and is small enough to keep in memory.

**Screenshots for the live view.** Rejected because a periodic image is either stale or expensive, and it cannot show the cursor and highlights as they move.

**A viewer without `allow-same-origin`.** Rejected because rrweb's replay cannot work without it, as described above. Replacing the viewer with a hand-written DOM renderer would remove the requirement and would need its own security review; it was not worth the code.

**Rendering the replay in the app's own document.** Rejected because recorded markup would then sit in the same document as the app's session data; the iframe boundary and the script-free child keep it out.

**Leaving `useVirtualDom` on.** Rejected on the observation above; revisit when rrweb's live-mode virtual DOM is fixed or when very large recorded pages make the cost of turning it off visible.

## Acceptance criteria

- A model can complete a login, search, and table-reading task on a local site using only `browser_*` tools without writing a selector, and a step after the first on a page reports a delta unless the URL changed.
- Opening the first `browser_*` call of a session opens the Browser tab by itself; the mirror shows the cursor and highlight, the timeline fills, and replay plays the retained history.
- A typed password does not appear in any recorded event.
- A navigation to `169.254.169.254` is refused, with or without an allow list.
- The unit specs for perception, recording, and grid addressing hold the repository's per-file coverage bar.
- The benchmark script reports the tokens of a full listing against a delta on local pages.

## Risks

- The page script's notion of "actionable" is a heuristic; a custom widget with no role, name, or pointer cursor can be missed and only reached through the grid.
- rrweb records the DOM, not pixels: canvas, WebGL, and video are blank in replay.
- The viewer's same-origin arrangement is only as safe as the viewer's own code and CSP; any new viewer feature that reads recorded data as HTML or script would break the argument above.
- Holding one Chromium process for all sessions saves startup time but shares a crash; contexts isolate cookies and storage, not the process.
- The token savings from deltas depend on pages that change little between steps; a page that re-renders most of itself falls back to the full listing.
