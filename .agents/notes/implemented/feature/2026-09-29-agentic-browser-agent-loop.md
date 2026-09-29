# Agent Note: Model-directed browser waits and page decisions

Status: implemented

## Problem

Browser agents need to choose their next action from page evidence. Fixed waits, stale element numbers, and browser dialogs that resolve without the model leave the agent guessing or remove a decision from its loop. The live view also needs to distinguish ongoing work from a page that did not change.

## Decision

`browser_observe` accepts `query` to return matching actionable elements by visible name, hint, role, or value. `browser_wait` accepts one condition: elapsed milliseconds, text appearing or disappearing, a URL substring, or an observed element becoming visible or hidden. Action results explicitly report a page update or no visible change, so the model can decide whether to wait, observe, or take another action.

When an observed element no longer resolves, the browser refreshes it only if one element with the same fingerprint remains in the same frame and the main URL has not changed. An ambiguous or missing target returns an error for a fresh model observation. JavaScript dialogs remain open and return their message as untrusted page content; `browser_dialog` lets the model accept, dismiss, or answer a prompt.

The session timeline publishes action start and completion states (`running`, `waiting`, `done`, `unchanged`, or `error`) under one sequence number. The viewer updates that entry when the action completes, displays page titles in its tab strip, and labels each timeline state. The page remains agent-controlled; the sidebar viewer remains watch-only.

## Alternatives considered

**Use a longer fixed delay after every action.** Rejected because fast pages would pay the delay while slow pages would still return before their result; a condition gives the model evidence tied to the task.

**Retry a stale number against the closest match.** Rejected because duplicate controls can produce a confident click on the wrong target; only one exact fingerprint match in the same frame is safe to refresh automatically.

**Dismiss JavaScript dialogs automatically or route every dialog to human approval.** Rejected because automatic dismissal hides a decision from the model, while requiring the person to decide each page prompt interrupts an otherwise autonomous task. The model receives the message and chooses the response.

**Make the mirrored page directly interactive for manual takeover.** Rejected because the viewer is an rrweb replay, not the live Playwright page. Forwarding user input would create a second action channel with different page state; the agent remains the page's only controller.

## Consequences

The model has explicit controls for locating, waiting, and responding to page state without adding a second page-control protocol. A dialog keeps its initiating timeline entry in the waiting state until the model resolves it. The viewer reports activity and results but does not provide direct user input to the page.

The `browser_*` tool definitions have a higher fixed token cost because `browser_dialog` is a separate action. Query matching is literal and covers actionable element metadata; reading arbitrary long-form text remains the job of `browser_extract`.

## Testing

Real Chromium tests cover query results, text and element waits, late page updates, unique stale-target refresh, ambiguous-target refusal, dialog decisions, and the viewer's title and timeline states. The keyless tool journey continues to cover a login, search, table, slow page, and private recording.
