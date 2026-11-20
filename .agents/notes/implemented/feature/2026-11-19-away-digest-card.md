# Agent Note: Cross-session away digest card after five minutes

Status: implemented

## Problem

Users returning to TraceAgent after leaving the tab hidden for several minutes had to inspect the sidebar row by row to tell which Sessions had finished and which were still running.

## Decision

`packages/client/ui-conversation/src/client/skeleton/away-digest.ts` adds `useAwaySince` (tracking `document.visibilityState` transitions and recording the leave timestamp when returning after `AWAY_THRESHOLD_MS = 5 * 60_000`) and `buildAwayDigest` (a pure projection over `SessionListState` that skips blank and subagent rows, counts running Sessions, and returns the total finished count plus up to `DIGEST_LISTED_SESSIONS = 3` newest finished Sessions). `AwayDigestCard.tsx` renders the dismissible `role="status"` card in `ConversationRoot.tsx` with clickable Session buttons and EN/ES copy, omitting itself whenever no Session finished or is running.

## Alternatives considered

**Persist `awaySince` in `localStorage` or add a backend digest endpoint.** Rejected: tab-local `visibilitychange` tracking over the already-loaded `SessionListState` requires no backend changes or new session events, trading off persistence across full page reloads and other tabs.

**Show a modal alert on return.** Rejected: a dismissible polite status card avoids blocking the workspace when the user comes back.

## Consequences

Returning after five or more minutes surfaces a calm cross-Session summary with direct Session links and zero backend coupling; state resets on reload and does not aggregate across tabs.
