---
description: "Browser Chat target that renders Session conversation nodes, historical images, actions, localization, and scroll state."
kind: "package-reference"
---
# @eddym06/traceagent-client-ui-chat

English | [中文](README.zh.md)

## Summary

Use this package to render a browser chat from recorded Session conversations, including historical images, localized actions, and restored scroll position. Compact display folds completed-turn process rows while keeping the final answer and independently useful context visible; packed historical Assistant runs remain collapsed. Local transcript and steering submissions appear immediately, remain in their original surface, and disappear atomically when authoritative Session records arrive, while queued submissions stay outside Chat. The package does not assemble or modify model requests.

## Table of Contents

- [Mentions, edits and undo review](#mentions-edits-and-undo-review)
- [Reference previews](#reference-previews)
- [System prompt row](#system-prompt-row)
- [Turn token usage](#turn-token-usage)
- [Completed-turn footer](#completed-turn-footer)
- [Turn Process Folding](#turn-process-folding)
- [Scroll ownership](#scroll-ownership)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="mentions-edits-and-undo-review"></a>
## Mentions, edits and undo review

File-mention providers receive the viewed Session ID with the closing-turn owner, so links into inherited history can address the fork itself.

Editing or re-running a message starts a fork before that turn. A fully tracked in-place suffix with no files to restore is consumed automatically; other in-place changes require the undo review, and conflicts remain protected. The source conversation is retained.

Opening or cancelling the message editor leaves workspace files unchanged; undo review starts only when the edited text is sent.

Undo review labels a path observed during a shell comparison as having an unknown writer; the label does not attribute concurrent changes to the shell.

<a id="reference-previews"></a>
## Reference previews

Sent file references and skills confirmed by the message’s logged invocation open in the right Sidebar. File paths use the viewed Session; skill names resolve through its current input-trigger source. Both use the prose file-link dotted underline on hover or focus. Sessions, directories, and command labels remain non-navigating references.

<a id="system-prompt-row"></a>
## System prompt row

Each nonempty appended `system/message` owns a collapsed prompt row, including a complete prompt at the start of a headerless window; the same-step header does not duplicate it. Chat also shows a collapsed `System prompt` row for a non-empty initial request, explicit message-series start, or `system/message` surface node replacement whose text differs, reading the last nonempty surviving system node in surface order at the `request/header`; a non-initial request whose preceding header is outside the loaded history window also shows one. A resume repeats the row even when its system text is unchanged, including after pagination supplies the preceding header and system node; same-series config-only or tool-only changes, tool steps, and retries create no repetition, and a `system/message` event is never rendered as a transcript message. The row appears before that request's user messages, matching the provider envelope, and expands to the exact model-visible text with its original line breaks. A request whose system node is empty or outside the loaded window creates no row until the page holding the node arrives.

<a id="turn-token-usage"></a>
## Turn token usage

A completed Turn shows an expandable usage row only when the loaded window includes `turn/start` and every started model attempt reports safe, exact usage. The row omits unavailable optional buckets. Incomplete or contradictory accounting hides the complete disclosure instead of presenting a partial total.

<a id="completed-turn-footer"></a>
## Completed-turn footer

The completed-turn action footer starts 20px below the preceding prose or extension content.

-----

<a id="turn-process-folding"></a>
## Turn Process Folding

Settings → General exposes a persisted, localized `Normal` / `Compact` conversation-display preference in the `ui-chat` namespace; `Compact` is the default. Normal leaves process rows visible and renders no Turn-process control. In Compact mode, the System prompt remains independently visible before the opening User throughout the Turn. Context injection, reasoning, Assistant material, Tool rows, and Retry rows remain expanded while a Turn is open. At `turn/end`, its latest Step becomes the final-answer boundary only when it contains non-blank text, an image, or an unknown visible block—and no Tool-call block; preceding Context injection, reasoning, earlier Assistant material, Tool rows, and Retry rows then collapse by default. The control reports Turn-wide durable counts for non-subagent Tool calls, reply-bearing Assistant messages before the final answer, and subagent delegation calls; zero-valued segments are omitted, the Tool and subagent figures are mutually exclusive, and neither System prompt nor Context injection contributes a count. When all three counts are zero, the process still folds and the control reads `Thought for a while`. A full-width divider below the summary separates it from the answer or expanded process rows. User and steering messages, System prompt, error, max-token, and turn-tail rows stay outside, and a closed Turn with no final answer keeps all process evidence visible. A newly available process control is inserted without changing the relative order of existing rows: opening human input precedes the control and process rows from their first projection, while System prompt remains above that input. While older history remains available through Load earlier, process controls stay absent and no members are hidden; once history is complete, every eligible closed Turn uses the collapsed default immediately. Stable Chat Node Seats keep every renderer mounted, hidden members add no flow spacing, and a closed control sits 8px above its answer only when no independent input intervenes. Completion collapse does not depend on tail-follow position, so a reader above the tail may see the transcript reflow. An automatic collapse that would hide keyboard focus keeps the group open and leaves focus in place; a manual close focuses the process control before hiding its members. The session-scoped store records only manually expanded Turn-and-answer-Step generations; a different answer generation starts collapsed.

A closed Turn's discrete process pill ends with its verification state, derived from the Turn's commands via `assessVerification` and shown with an `inferred from command` indicator: it classifies shell commands (`test`, `typecheck`, `lint`, `build`) checking both `isError` and non-zero `[exit code: N]`, signal, or timeout markers, preserves failures across categories, and reverts to `unverified` whenever a subsequent `edit` or `create` invalidates earlier checks. The Turn-usage dialog adds a `Cost (estimate)` row when the `ui-chat` settings section carries a `modelPricing` table (USD per million tokens, keyed `provider/model`, empty by default) and the Turn used exactly one priced route; cached input uses `cacheReadPerMTok` and every cache price falls back to the input price. Settings → General exposes this table for viewing and editing. `StatsPills` sums cumulative session USD cost (`deriveSessionCostUsd`) using the live `modelPricing` store and renders at most one `LimitPill` (amber on `warn`, red on `reached`) folded by `turnLimitDefinition` from `'guard/limit-event'`.

In Compact mode the Turn's process control keeps its chronological place under the opening User message from the first step to the last, so closing the Turn moves no row. While the Turn runs, `ChatView` draws a live strip at the end of the flow with the running action (`Reading…`, `Editing…`, or `Thinking…` before any action) and, after 15 seconds, the elapsed time; the strip is not a live region and disappears with the Turn.

-----

<a id="scroll-ownership"></a>
## Edited files bar

After a Turn finishes, the `conversation.input.dock` entry `edited-files` lists the files that Turn changed, with line totals taken from the persisted `fileDeltas` of each successful tool result. **Keep** dismisses files; **Undo** opens a confirmation island that lists the files one by one, each with its own Undo button, and an **Undo all** footer when more than one file is listed. Undo calls the Session `revertFiles` Remote and marks a file restored only when the Host reports it so; a refusal or failure shows its cause under the file and leaves it pending. Decisions persist per Session in `localStorage`. The bar is hidden while the Session runs. Expanding a settled Turn's activity pill also shows a trace waterfall of timed steps and a read-only Changes card.

On phones (`html[data-presentation="mobile"]`) the same bar becomes a two-line summary, hides while an approval or question waits, and its summary opens a review sheet instead of the dropdown. The sheet lists one card per pending file: swiping right keeps it, swiping left undoes it through the same `revert` verb as the island, and tapping shows a compact diff built from the `diffs` hunks in the tool result metadata (a file without recorded hunks shows a notice) alongside explicit Undo and Keep buttons. `mobile-review.ts` holds the pure row and swipe-threshold logic.


## Scroll ownership

Chat restores semantic anchors across history prepend and renderer remounts. Pinned scroll deliveries without reader movement update follow ownership immediately, before subsequent layout changes can invalidate their floor. Reader movement remains pending until the sampling interval or `scrollend`, even inside the follow threshold, so layout growth cannot erase small scroll gestures. While the reader is pinned to the floor, `ResizeObserver` follows the new floor and selects the latest loaded Turn without reading row geometry. Once the reader moves away, flow-height changes preserve the top position and the reading-line geometry selects the active Turn. Turn-rail previews paint above sticky Markdown code-block banners, while the rail frame remains inside the transcript band above the composer.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package renders logged conversation state in the browser and registers nothing model-facing.

#### KV Cache effect

None; Chat presentation does not assemble or mutate provider requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The transcript reflects the loaded Session window** — older transcript nodes become available only after Session Controller loads the preceding event page. Turn navigation is wider than the window: the rail merges the loaded Turns with the host `turnOutline` projection, so every started Turn gets a fixed-pitch mark (10px apart; a ladder taller than the frame scrolls inside it with gradient fades), and activating an unloaded mark pages history through the Turn's `turn/start` seq before landing on its row. Without the projection (assemblies not mounting `dsh-session-turn-outline`) the rail falls back to loaded Turns only.
- **Rail previews are card-sized** — one prompt line (50 characters) and up to three response lines (120), on loaded and unloaded Turns alike; an unloaded Turn's response arrives from the outline only once the Turn settled, so an open Turn previews its prompt (or just the Turn number) until then.


<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

**Runtime invariant:** No companion is published. Conversation and Slot registration enforce Chat target consistency.
