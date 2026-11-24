# Agent Note: A readable live pill, a pill that cannot vanish, and a sturdier agent browser view

Status: implemented

## Problem

1. The live pill named each action for 800 ms. The agent runs tools far faster than a person reads, so `Reading` and `Writing` flashed past unseen.
2. Each process segment's pill was drawn by the node seat of the segment's last step. While older history loaded, or when that node was momentarily absent, the seat rendered nothing and the pill vanished, leaving steps without their trace.
3. The agent browser view could stay blank. If one rrweb event threw while it was applied, the poll loop caught the error without advancing its cursor and fetched the same batch again forever, showing `Reconnecting`. A cursor past the end of a reopened tab log also waited out the 20 s long poll instead of restarting. The agent's page was pinned to the top of the pane with a large empty area below it, and the chrome looked dated.

## Decision

- `useLiveDwell` paces the pill. Thinking and generic work keep their 800 ms hold, a terminal command holds 1 s, and every other action holds 2 s. A repeat of the action on screen counts as the same step and extends it, never beyond 5 s while another action waits; with no next action the step stays until one appears. At most three actions wait, so the display never lags far behind.
- Segment pills are siblings of the node seats, rendered by `ChatNodeList`, so a pill outlives its last step's seat.
- The viewer applies each event inside `try/catch`. A failed event, or an event that arrives with no snapshot to build on, drops the player and asks again from the latest snapshot (cursor 0, at most once every 2 s). A watchdog does the same when a browser is open and nothing is drawn for 3 s. `TabLog.pull` treats a cursor past its log as a restart and no longer waits.
- The agent's page is centred at its true proportions and the touch layer follows it, so clicks keep the page coordinates the agent uses. The chrome gains a favicon-initial tab strip, a floating address bar with a load line, a floating action pill over the page, and three buttons: copy address, open in the user's own browser (`ta-open-external`, http(s) only), and the agent activity timeline.
- The new viewer strings are English and Spanish; the frozen `zh` entry falls back to English for them.
- A real run showed a segment pill still reading `Asking…` after the agent went idle, with the final paragraph below it, although the log held `turn/end`. `deriveTurnSegments` now marks the last segment live only while the agent runs (`running`) as well as while the Turn is open, and anchors the last segment's pill after the Turn's last model paragraph, so the pill sits at the bottom and paragraphs stay above it.
- Segment pills start closed in the compact transcript. The chevron of a pill that hangs below its steps points right when closed and up when open. `propose_next_actions` no longer counts as the `ask` kind, so `Asking…` names only `ask_user_question`, and a pending question keeps the segment live while the agent waits idle for the answer. The normal transcript draws no segment pills.

## Alternatives considered

No alternatives were recorded when this was decided. The note records these choices: a longer per-action hold, capped at 5 s and three queued actions, instead of showing every action; and a resync from the latest snapshot at cursor 0, at most once every 2 s, instead of retrying the same batch (see Consequences for what each costs).

## Consequences

- A hold of two seconds can leave the pill behind the real tool by up to two actions' worth; that is the intended trade for readability.
- The viewer's rrweb behavior was checked in a stub harness (chrome, centring, activity sheet), not against a live agent run; the resync path is covered by the recorder test and by reading the loop, not by an end-to-end test.
- Reconnecting from cursor 0 re-sends the latest snapshot, which costs one full page payload per resync.
