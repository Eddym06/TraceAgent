# Agent Note: Browser actions wait less, say more, and cost less context

Status: implemented

## Problem

A review of the agent browser found five costs that every browser-heavy session paid:

- Every click on a plain button waited up to 1.5 s for a navigation that almost never came.
- The action delta reported elements that appeared or disappeared, but not an element that changed state in place (a checkbox ticked, a button enabled, an accordion expanded), so the model took another `browser_observe` to find out.
- A form with ten fields cost ten tool calls and ten round trips through the model.
- Old page views stayed in history at full size. A long browsing session carried dozens of stale element listings and screenshots that no later step could act on.
- Each action read `document.body.innerText` for the CAPTCHA check and slept for the agent cursor animation even when nobody was watching the live view.

## Decision

- **Navigation wait by likelihood.** `willNavigate` now answers `likely`, `possible` or `none`. A link or a submit keeps the 1.5 s grace; a plain button waits 300 ms; anything else does not wait. Once a navigation request has started, the action waits for it to commit (up to 10 s) whatever the grace was, so a slow server is not reported as a page that stayed put.
- **`Changed (n):` in the delta.** The observer remembers each element's state flags (checked, selected, expanded, pressed, disabled, value) by its stable id and lists the elements whose flags changed, capped at 15 lines.
- **`browser_fill_form`.** One call sets up to 40 fields by element id: text fields are filled, checkboxes and switches take true/false words (Spanish "sí" included), radios are switched on, native selects take a label or a value. It never submits; the model clicks the submit button after reading the delta. A field that cannot be set (disabled, read-only, a file input, not a field) is listed by id with the reason, and the other fields are still filled. The preset's `Choosing tools` block names it, only when it is registered.
- **Superseded browser results collapse on compaction.** `compaction-tool-result-pruner` gains `supersededPrefixes` (default `['browser_']`), `keepRecentSuperseded` (2) and `supersededHeadChars` (400). When the pruner runs, every matching tool result older than the newest two keeps its first 400 characters (the page address, title and top of the listing) and a marker that a later result shows the current state; its images are dropped with a count. The newest two stay whole, so the model always holds the page it is acting on.
- **Lighter per-action work.** The CAPTCHA check reads the text the observation already gathered when the observation is of the current URL, and falls back to `innerText` otherwise. The cursor still moves, but the pacing sleep runs only while a live view is open (a pull is waiting, or one came in the last 15 s).

## Alternatives considered

- **Loading rarely used browser tools on demand.** Preset tools are mounted in a scoped context that `ctx.tools.restrict()` cannot hide, and the agent-presets README warns that swapping tools mid-conversation strands calls the model already planned. Doing it properly needs tool groups in the core registry; left for a separate decision.
- **Merging `browser_console`, `browser_network` and `browser_perf` into one tool.** The 2026-11-17 diagnostics note measured tool selection with them separate and rejected a single diagnose tool. Merging saves about 250 tokens per request (the three schemas are about 3k characters of 13.4k for all browser tools). Not done without a new measurement.
- **Dropping old browser results entirely.** The head of an old view tells the model which pages it already visited; a marker alone loses that.

## Known limits

The real-browser tests (`browser.spec`, `viewer.spec`, `profile.spec`) were written but not run in the authoring environment, which could not download Chromium. Unit tests cover the navigation classification, the state delta, the field planner, the challenge text and the watch window. The `cordis-tool-round` web snapshot was updated by hand for the new tool schema and preset line, because the web runner needs a browser too; a `TA_SNAPSHOT=refresh` run should confirm it.

## Consequences

Plain button clicks return up to 1.2 s sooner. Forms take one call. Long browsing sessions shrink when compaction runs instead of carrying every old listing.
