# Agent Note: A phone interface for supervising the agent that runs on the PC

Status: implemented

## Problem

The phone presentation (`html[data-presentation="mobile"]`, chosen by width or `?view=mobile`) was the desktop layout squeezed into one column: a chip rail on top, a wrapped title row, a two-row composer, and an approval or the edited-files bar competing for the same strip. A person holding the phone does not write code; they watch the agent, answer its approvals, stop it, and decide what to keep. Those four actions were either hidden (Stop lived inside the composer's send button), scattered (background jobs inside an Overview menu), or too small to hit.

## Decision

The phone becomes a supervisor surface assembled from the existing plugins, with no new package and no change to the agent loop.

**Header.** `ConversationSessionHeader` renders a supervisor bar when `useMobilePresentation()` is true: the brand glyph (`TraceGlyph`, animated while a turn runs), the session title, the connection state, and a new phone-only list slot `conversation.session.header.mobile`. `ui-jobs` registers the **Background** chip there: a pill with a spinner and live count that opens a `BottomSheet` listing the session's jobs and its running subagents with elapsed time and Stop (`jobKill` for jobs, the child's conversation cancel for subagents). The sessions-menu button of the app frame floats over the header's left edge on the conversation panel, so the conversation costs no extra row; it subscribes to the active panel itself so a panel change re-renders only that button. The Chat and Trajectory view tabs and the desktop Overview chip rail are not drawn on phones.

**Status strip.** Under the header, `StatusStrip` shows the pulse, the active plan task (or "Working"), a clock, "Step n of m" from the `todos` projection, and a Stop button while a turn runs. A pending approval or question replaces it with a warning "waiting for your approval" state and no Stop. The clock counts from the moment this page saw the turn start, because the conversation snapshot carries no turn timestamp.

**Approvals.** The existing approval takeover gets a phone layout only: full width, a warning glow, a command block that scrolls sideways, and two 52px answers. The edited-files dock returns null while an approval is pending on a phone.

**Composer.** One line: `+`, the draft, and a microphone inside the pill; Send replaces the microphone once there is text, and Stop remains the primary button while a turn runs with an empty draft. The card is a CSS grid on phones (the row wrappers use `display: contents`), and its second line (model chip, access glyph, current mode glyph) is folded to nothing until the card has focus, a draft, or an open menu. The mode trigger shows only the glyph of the current mode, and its menu, like the access menu, is portaled on phones so it opens upward inside the screen. The microphone uses the Web Speech API through `speech.ts` and inserts each finalized phrase with the composer's paste command; a browser without the API shows a toast.

**Changes.** The edited-files bar becomes a two-line summary with 44px Undo and Keep. Its summary opens a review sheet with one swipe card per pending file: right keeps, left undoes through the same `revert` verb, tap opens a compact diff built from the `diffs` hunks in the tool result metadata.

**Drawer and cards.** `ui-sidebar` registers a light/dark toggle in `sidebar.footer.action`, rendered only on phones. The `propose_next_actions` card stacks its choices as full-width 48px buttons whose labels wrap.

**Flat surfaces and no overflow.** Phones draw flat surfaces: the liquid-glass refraction filter is not mounted, the user bubble and composer are solid layers, and the chat rail is an accent-tinted timeline. A phone-only block in the conversation stylesheet lets every flex child shrink, breaks long paths anywhere, and scrolls code blocks and tables inside their own box, so the page never scrolls sideways. The hero shows the glowing mark over the headline, the workspace chip, and the same one-line composer; the hero Agent chip is hidden because the composer carries the mode glyph.

## Alternatives considered

**A separate mobile client package.** Rejected: every piece would have duplicated state the existing plugins already own (jobs, checkpoints, modes, models), and the two presentations would drift.

**A fake progress percentage in the strip.** Rejected: only a plan gives a real fraction, so without one the strip sweeps indeterminately.

**Hiding the access chip to follow the sketch exactly.** Rejected: Access is the safety control, so it stays as a glyph beside the mode glyph.

**Moving the Overview chip rail into the header.** Rejected for now: Review and Background have phone homes (the dock sheet and the chip); Files, Terminal, MCP and Context stay on the desktop presentation.

## Known limits

The phone cannot reach the Files, Terminal, MCP and Context tabs or the Trajectory view. The review sheet's diff needs `diffs` in the result metadata, so sessions recorded before it existed show a notice instead. Subagent rows time from first sight. The status strip clock restarts when the page reloads mid-turn. Dictation depends on the browser: Chromium and Safari provide it, Firefox does not. No recorded-session snapshot covers the phone layout; the snapshot lane is keyless but needs a POSIX host, so it was not refreshed here. The mode menu still ends with the "Customize instructions" row.

## Consequences

`ui-sidebar` now requires the `theme` service and gains a dependency on `ui-theme`; `ui-jobs` requires `remote` and `remote.session`; `ui-conversation` reads `connection` optionally. `ConversationSessionHeaderInjected` gains `hooks.connectionState` and `stop`, and the Slot map gains `conversation.session.header.mobile`, so the client slot catalog was regenerated. Desktop markup is unchanged apart from three transparent seat wrappers in the composer row (`display: contents`), the `aria-expanded` and `data-mode` attributes on the mode trigger, and a `data-desktop-only` mark on the remote-control trigger. Session events, the Python and TypeScript SDK projections, and the session format are untouched. Snapshots whose DOM includes the composer row or the sidebar footer on a phone may need a refresh on a POSIX host.
