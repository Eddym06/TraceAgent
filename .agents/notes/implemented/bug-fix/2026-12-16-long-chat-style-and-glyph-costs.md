# Agent Note: Long chats avoid whole-history style recalculation and per-turn glyph trees

Status: implemented

## Problem

The `node 24 / benchmarks` lane failed `benchmarks/long-session-browser/long-session.bench.ts` (see [frontend performance budgets](../testing/2026-09-06-frontend-performance-budgets.md)). On a 240-turn history the web chat kept the main thread busy for about 11 to 18 seconds after a streamed response arrived, and paging in earlier turns ran over its 875 ms budget. Chromium traces showed most of that time in style recalculation and forced layout over the whole history, not in React:

- Sibling combinators whose subject is any element (`.flatList > * + *`, the chat column's adjacent-sibling gap rule, the `~` rules that hid message actions on every prompt but the newest) make Blink re-match every later sibling when one row changes, so a new streamed row re-styled the full history.
- `--ta-composer-height` and `--ta-conversation-viewport-height` are written on the scroll host while streaming and were inherited by every row, so each write invalidated style for the whole column.
- Every foldable turn header rendered `TraceGlyph` in `beam` mode: about 150 SVG nodes with masks and filters per turn, animated while on screen. At 240 turns this was more than half of the page's 53 700 DOM nodes.
- `glass-lens.ts` measured and then wrote `backdrop-filter` one element at a time. Each write invalidates layout, so a page of 40 new message bubbles forced about 200 layouts.

## Decision

- `WorkspaceBrowser.module.css` and `ChatView.module.css` use `:not(:first-child)` and a `.column > :not([hidden])` margin with a `::before` offset instead of universal sibling subjects.
- `.column` resets the two inherited viewport properties to `initial`; only the composer stack reads them. The composer dock fade moves into `--ta-composer-dock-fade`, read by `InputBar.module.css`.
- `ChatView.tsx` marks every prompt except the newest with `data-chat-flow-earlier-prompt` (through `ChatNodeSeat.tsx`), and `MessageIconActions.module.css` hides actions with that attribute instead of a `~` rule.
- `TurnProcessNodeView.tsx` renders the beam glyph only once the header has been within one scrollport height of `[data-conversation-scroll]`, using `useNearScrollport` (`packages/client/ui-chat/src/client/chat/near-scrollport.ts`, one shared `IntersectionObserver` per scrollport). Before that it renders a same-size placeholder, so layout and scroll anchoring do not move. Once near, the glyph stays mounted.
- `glass-lens.ts` reads the size and radius of every new lens element first and writes all filters afterwards (`applyAll`), for the initial scan, mutation batches and first resize callbacks.

## Alternatives considered

**Raise the benchmark budgets.** Rejected: the delay is visible to users on long chats; the task was to remove its cause.

**`content-visibility: auto` on history rows.** Rejected: skipped rows report placeholder sizes, which breaks the prepend anchor and jump-to-turn geometry that `ChatView` measures.

**Render message action buttons lazily.** Rejected: it would cut the accessibility-tree size that Playwright role queries walk, but keyboard and screen-reader users would lose the buttons on rows they have not hovered.

**Unmount the glyph again when a header leaves the scrollport.** Rejected: scrolling back would rebuild the SVG each time; keeping it once mounted bounds the cost by what the reader actually visited.

## Consequences

On a local run of the long-session benchmark the response settles in about 0.8 s instead of about 11 s, and the DOM at 240 turns drops from about 53 700 to 21 700 nodes. Paging earlier turns is the closest budget (about 860 ms of 875 ms locally); the remaining cost is mostly Playwright's role query over about 2 700 buttons and the prepend anchor's required layout read. Turn headers far from the viewport show an empty placeholder until scrolled near, which is never visible because the margin is a full scrollport height. `packages/client/ui-chat/tests/near-scrollport.client.spec.tsx` pins the hook; the style specs pin the selector changes.
