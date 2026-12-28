---
description: "The Browser tab of the right Sidebar: a live mirror of the agent's browser with timeline and replay, and the rows that present browser_* tool calls, for users and maintainers of the web client."
kind: "package-reference"
---

# @eddym06/traceagent-client-ui-sidebar-browser

## Summary

Use `ui-sidebar-browser` to show what the agent is doing in its browser. It registers the `browser` tab type in the right Sidebar, which embeds the live viewer served by `tool-browser` (cursor, highlights, action timeline, replay), and draws each `browser_*` tool call as a one-line row that opens the tab. The first `browser_*` call of a session opens the tab by itself. It follows the app's light and dark theme and never shows text the agent typed.

## Table of Contents

- [What it registers](#what-it-registers)
- [The viewer frame](#the-viewer-frame)
- [Tool rows](#tool-rows)
- [Subagent browsers](#subagent-browsers)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="what-it-registers"></a>
## What it registers

The client plugin injects `sessions`, `slots`, `locale`, `sidebarRight`, `sidebarRightTabs`, and `theme`. It registers the `browser` tab type with a guide entry, the tab body, the chip title, English and Spanish dictionaries, the subagent notice in the chat header, and one row under each `browser_*` wire name. The host half is empty. The tab reads the session's browser only through the viewer routes of [tool-browser](../../browser/tool-browser/README.md), so a deployment without the browser service shows an empty viewer.

<a id="the-viewer-frame"></a>
## The viewer frame

The body is one iframe pointing at `/_ta/browser/s/<session>/viewer`, sized to the Sidebar, so at 420 px and at fullscreen widths the same page reflows. The frame carries `sandbox="allow-scripts allow-same-origin"`: the viewer is first-party code served by the app, and the page it replays sits one level deeper in an iframe that rrweb creates with `sandbox="allow-same-origin"` and no `allow-scripts`, so recorded page scripts never run. The theme reaches the frame as a `postMessage` on the app's own origin and on later changes, without reloading it.

<a id="tool-rows"></a>
## Tool rows

Each row shows the action and its target (address, element number, grid cell, or key) and a button that opens the tab; `browser_screenshot` rows also show thumbnails of the returned images. Text typed into a field is never part of a row, because the transcript is visible and the text may be a password. A call that is still running opens the tab once per session; rows of finished calls, such as a reloaded transcript, open nothing. The viewer identifies tabs by page title and shows whether the latest action is working, waiting for the model to resolve a page dialog, done, unchanged, or failed.

<a id="subagent-browsers"></a>
## Subagent browsers

A subagent has its own chat and its own browser, and the Browser tab belongs to a chat, so changing chats changes the browser on show. While a subagent of the open chat works with a browser open, the header shows a button that enters that subagent's chat; it reads `/_ta/browser/open` every two seconds, and only while a subagent works. Entering a subagent's chat opens the tab once if that subagent has a browser or the recording of one, also when its calls have finished.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package draws the browser view in the client and registers nothing model-facing.

#### KV Cache effect

None; the tab reads the viewer routes over HTTP and assembles no model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>
- **Watch only.** The viewer mirrors the page; clicks and typing in it do not reach the agent's browser.
- **Depends on the viewer routes.** The tab needs the `tool-browser` service in the same process; it does not fall back to screenshots.
- **No notice on a phone.** The phone header does not show the subagent button; its Background sheet lists running subagents.
- **One session at a time.** The frame follows the session the tab was opened for; switching sessions reloads it.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. The tab's only runtime state is the frame element and the last theme sent to it, written by the body that owns them; there is no second observation to compare.
