# Agent Note: A speaking agent, live process rows and liquid-glass surfaces

Status: implemented

## Problem

While a Turn runs in the Compact transcript, `isProcessMember` folded every Assistant step except the latest one that had not called a Tool. A step that said "I'll read the config first" and called a Tool in the same message was therefore hidden under the pill, and the reader saw the agent act without ever hearing it. The pill itself sat directly under the user's message, so the newest activity rendered at the top of a growing block instead of at the foot of the flow where the eye follows streaming output.

The chrome around the chat was flat: the composer, sidebar and menus were opaque fills on a single-colour canvas, so glass effects had nothing to refract, and the opened thought was a plain indented block of text.

## Decision

**Narration stays in the flow while the Turn runs.** `isNarrationStep` (`contract/turn-process.ts`) is true for an `assistant-step` with a non-blank `text` block. `isProcessMember` returns false for it when `range.endSeq === null`, so a running Turn shows what the agent says, even when the same step also calls Tools. A settled Turn folds the same steps under the pill exactly as before: the Normal and Compact transcript modes are unchanged.

**The pill stays at the Turn's opening rank while `LiveActivityStatus` tracks the foot.** Originally `presentationPosition` (`chat-snapshot-builder.ts`) moved a running `turn-process` control to `Number.MAX_SAFE_INTEGER`; that placement was superseded by [the stable Turn process control Agent Note](2026-11-20-stable-turn-process-control-and-live-strip.md), which keeps the control under the user's message and moves live foot status to `LiveActivityStatus`. `ChatView` derives its follow-scroll tip from the last node that is not a `turn-process`, so a freshly sent user message still pins the view to the bottom.

**A running Turn lists its groups as rows.** `ChatNodeSeat` shows each phase-group header while `live`, without requiring the pill to be open, and a group's detail cards stay folded until that group's own row is opened. `groupMembership` adds `recency` (0 is the newest visible group; reasoning and context groups never count). `ActivityGroupHeader` writes `data-recency` capped at 5 and fades older rows to 0.85, 0.62, 0.42, 0.28 and 0.18 opacity; hover, focus and an open row restore full opacity. Reasoning groups get no row while live because the pill already narrates thinking.

**Liquid glass is token-driven.** `traceagent-tokens.css` defines `--ta-aurora`, `--ta-glass-fill`, `--ta-glass-fill-strong`, `--ta-shadow-glass-edge` and `--ta-shadow-glass-lift` for both themes. `body` paints the aurora with `background-attachment: fixed`; `AppFrame` and `ConversationRoot` are transparent so it shows through. The composer card and the sidebar root use the fill, the lit rim and the two-layer lift; menus, listboxes and popups add `--ta-glass-blur`. The composer card and the sidebar root carry no `backdrop-filter` and no `transform`, because either makes the element the containing block of its `position: fixed` descendants: with it the Settings dialog rendered inside the 256px sidebar.

**Outlines and shadows stay neutral.** The composer ring is a 1px neutral hairline at rest, a low-chroma slate-blue stroke while focused, and a slow slate sweep while the session processes; there is no coloured halo. Hover shadows on buttons, chips, the sidebar and the waterfall use neutral ink instead of the brand accent, the switch has no glow, `--ta-gradient-soft` is halved, and the aurora uses one cool hue at low chroma. The brand gradient stays on the wordmark and the glyph only.

**The opened thought is a card.** `ReasoningRow .thinkBody` has a neutral rail, a 260px cap with its own scroll and soft top and bottom fades, a caret while it streams, and an entrance animation. It keeps the secondary-tier font size and the 22px + delta indent that `chat-font-axis-styles` pins.

**The composer glides to its docked seat.** `useComposerGlide` measures the card while the hero shows and animates the difference with the Web Animations API on the hero-to-active edge (FLIP, 460 ms). The send and stop glyphs are keyed so the incoming one pops in, and a block that appears while the answer streams fades in.

**The timeline is a list of quiet rows, with no ribbon or per-row bars.** An earlier trace ribbon and the per-row duration bars repeated each other, so both are gone; the total time is already in the pill's summary. Each `ActivityGroupHeader` row is a monochrome icon per kind (`ActivityKindIcon`) on the hairline, the action, what it acted on, the wall time only for steps of one second or more, and the line delta. The chevron appears on hover, focus or while the group is open. A step that only speaks (`ActivityItem.narration`) reads as a plain message with a small node instead of a "Thinking" row, and a failed step shows the first line of its output (`ActivityItem.errorText`) under its row in the error colour, which is the only colour on the timeline.

**Tasks use colour only for what is happening now.** `TaskChecklist` drops the gradient discs: a finished task is a neutral disc with a drawn check and struck-through text, the active task is an accent ring with a turning arc, and waiting tasks are dashed outlines. `TaskProgress` is cut into one segment per task by a CSS mask; a solid fill covers the finished tasks and an accent run covers the active ones. The plan appears once, in the strip above the composer (`TodoPanel`, titled "Plan"), collapsed to one line and expandable; the chat no longer draws a second copy under the pill.

**The running pill pins above the composer.** `ChatNodeSeat` marks the live `turn-process` row (`data-turn-process-live`) and `ChatView.module.css` makes it `position: sticky` at `--dsh-composer-height` plus a gap, so the status stays in view while the reader scrolls. When the Turn closes the pill returns to its settled place above the answer with the glyph's finishing animation, which this change does not touch.

**The stats row carries a turn clock.** `ClockPill` (`StatsPills`) is the first pill: it counts `m:ss` (`h:mm:ss` from an hour) from the latest turn's start while the turn is open, and holds the total once it closes. It shows nothing for a turn without a recorded start, or one that closed without a recorded end. `formatElapsed` and `useElapsed` live in `use-elapsed.ts`, shared with the task island. The row wraps instead of truncating, and the clock never shrinks.

**The sent message is a neutral surface** (`--dsw-specific-bubble` is `--ta-surface-3`), and the Overview rail uses the same translucent fill as the sidebar, also without `backdrop-filter`.

## Alternatives considered

**Make narration visible after the Turn settles too.** Rejected: the Compact mode is an explicit reader preference that folds everything before the answer, and changing it reshapes nine settled-Turn expectations. The live bug is the swallowed speech; settled folding is a separate choice.

**Render the live feed inside the pill.** Rejected: the pill is one line by design, and rows between the agent's messages keep each action next to the message it follows, which is what makes older rows safe to fade and to open one by one.

**A coloured halo around the composer.** Rejected twice: as a blurred gradient layer it tinted the card fill teal, and as a coloured box-shadow it read as garish rather than professional.

**`backdrop-filter` on the sidebar and the composer.** Rejected: it traps fixed-position descendants, and over a smooth aurora the blur adds nothing visible.

**A hero-only ambient gradient.** Rejected: a 5% radial over near-white quantises into a hard-edged rectangle behind the title. The page-wide aurora is stronger and larger, so it does not band.

**Keep a trace ribbon or a waterfall card.** Rejected: each timeline row already carried its own duration bar, so the card repeated the rows and added height without new information.

**Draw the plan in the chat as well as above the composer.** Rejected: the same plan appeared twice under two different titles; one strip pinned above the composer is enough.

**Remove the settled pill and leave only inline rows.** Rejected for now: the settled pill carries the glyph's finishing animation, which is not part of this change.

## Consequences

A running Turn reads like a conversation: the agent's words stay visible, rows of what it did sit between them and fade as they age, and the pill is the live status at the foot. The cost is that the pill leaves its settled position while the Turn runs, so it jumps up under the user's message when the Turn closes.

`backdrop-filter` runs on the composer, the sidebar, the running pill and open menus. That is a bounded count, and the effect is Chromium-first by product decision; there is no non-Chromium fallback beyond the translucent fill.

Settled-Turn tests are unchanged except for the ordering of the running pill. New coverage: `isNarrationStep` and the live narration rule, `groupMembership` recency, ChatView's live rows and trailing pill, and the pill-last order in `conversation-node-definitions`. The live sequence was exercised in headless Chrome against a scripted streaming model server: narration visible, rows between messages, pill last, and the settled fold after the Turn closes.
