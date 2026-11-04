# Agent Note: A speaking agent, live process rows and liquid-glass surfaces

Status: implemented

## Problem

While a Turn runs in the Compact transcript, `isProcessMember` folded every Assistant step except the latest one that had not called a Tool. A step that said "I'll read the config first" and called a Tool in the same message was therefore hidden under the pill, and the reader saw the agent act without ever hearing it. The pill itself sat directly under the user's message, so the newest activity rendered at the top of a growing block instead of at the foot of the flow where the eye follows streaming output.

The chrome around the chat was flat: the composer, sidebar and menus were opaque fills on a single-colour canvas, so glass effects had nothing to refract, and the opened thought was a plain indented block of text.

## Decision

**Narration stays in the flow while the Turn runs.** `isNarrationStep` (`contract/turn-process.ts`) is true for an `assistant-step` with a non-blank `text` block. `isProcessMember` returns false for it when `range.endSeq === null`, so a running Turn shows what the agent says, even when the same step also calls Tools. A settled Turn folds the same steps under the pill exactly as before: the Normal and Compact transcript modes are unchanged.

**The pill moves to the foot of a running Turn.** `presentationPosition` (`chat-snapshot-builder.ts`) gives the `turn-process` control of a Turn whose `status !== 'closed'` the anchor `Number.MAX_SAFE_INTEGER`. When the Turn closes it returns to the rank under the opening user message. `ChatView` derives its follow-scroll tip from the last node that is not a `turn-process`, so a freshly sent user message still pins the view to the bottom.

**A running Turn lists its groups as rows.** `ChatNodeSeat` shows each phase-group header while `live`, without requiring the pill to be open, and a group's detail cards stay folded until that group's own row is opened. `groupMembership` adds `recency` (0 is the newest visible group; reasoning and context groups never count). `ActivityGroupHeader` writes `data-recency` capped at 5 and fades older rows to 0.7, 0.45 and 0.25 opacity; hover, focus and an open row restore full opacity. Reasoning groups get no row while live because the pill already narrates thinking.

**Liquid glass is token-driven.** `traceagent-tokens.css` defines `--ta-aurora`, `--ta-glass-fill`, `--ta-glass-fill-strong`, `--ta-shadow-glass-edge` and `--ta-shadow-glass-lift` for both themes. `body` paints the aurora with `background-attachment: fixed`; `AppFrame` and `ConversationRoot` are transparent so it shows through. The composer card, the sidebar root, menus, listboxes and popups use the fill, `--ta-glass-blur`, the lit rim and the two-layer lift.

**The composer halo sits outside the card.** `ComposerBorder` draws `.glow` with `box-shadow`, which never paints inside its own box, instead of a blurred gradient layer that tinted the card's fill. `.ring` keeps the 1px gradient stroke.

**The opened thought is a card.** `ReasoningRow .thinkBody` has a brand-gradient rail, a 260px cap with its own scroll and soft top and bottom fades, a caret and a flowing rail while it streams, and an entrance animation. It keeps the secondary-tier font size and the 22px + delta indent that `chat-font-axis-styles` pins.

## Alternatives considered

**Make narration visible after the Turn settles too.** Rejected: the Compact mode is an explicit reader preference that folds everything before the answer, and changing it reshapes nine settled-Turn expectations. The live bug is the swallowed speech; settled folding is a separate choice.

**Render the live feed inside the pill.** Rejected: the pill is one line by design, and rows between the agent's messages keep each action next to the message it follows, which is what makes older rows safe to fade and to open one by one.

**A blurred gradient glow behind the composer.** Rejected: the blur painted over the card interior and tinted the fill teal, visible on first focus in both themes.

**A hero-only ambient gradient.** Rejected: a 5% radial over near-white quantises into a hard-edged rectangle behind the title. The page-wide aurora is stronger and larger, so it does not band.

## Consequences

A running Turn reads like a conversation: the agent's words stay visible, rows of what it did sit between them and fade as they age, and the pill is the live status at the foot. The cost is that the pill leaves its settled position while the Turn runs, so it jumps up under the user's message when the Turn closes.

`backdrop-filter` runs on the composer, the sidebar, the running pill and open menus. That is a bounded count, and the effect is Chromium-first by product decision; there is no non-Chromium fallback beyond the translucent fill.

Settled-Turn tests are unchanged except for the ordering of the running pill. New coverage: `isNarrationStep` and the live narration rule, `groupMembership` recency, ChatView's live rows and trailing pill, and the pill-last order in `conversation-node-definitions`. The live visual sequence was not exercised against a real agent run; it is covered by the jsdom tests only.
