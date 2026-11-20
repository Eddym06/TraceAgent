# Agent Note: Session deep links via location hash (#/s/<id>)

Status: implemented

## Problem

Opening a Session updated the document title without changing the browser URL, so users could not bookmark, reload into, or share a link to a specific Session.

## Decision

`packages/client/ui-conversation/src/client/skeleton/session-deep-link.ts` provides `parseSessionHash`, `sessionHash`, and `useSessionDeepLink`, mounted in `ConversationRoot.tsx`. Opening a non-blank Session writes `#/s/<id>` with `history.replaceState` while preserving `history.state`, `location.pathname`, and `location.search` (such as `?view=mobile`). On initial load and on `hashchange`, a hash naming a known Session opens it; while the Session list has not loaded yet, a requested hash is held instead of overwritten and is dropped only after the list finishes loading without that id. Blank (unsent) Sessions are not published to the URL.

## Alternatives considered

**Use history path routes (`/s/<id>`).** Rejected: path routes require server-side fallback configuration across dev and static builds, whereas hash fragments work everywhere with client-only state.

**Use `history.pushState` on every Session switch.** Rejected: pushing an entry per sidebar click clutters the browser Back stack for normal in-app navigation.

## Consequences

Non-blank Sessions are bookmarkable and survive page reloads without altering server routes or Back-button history; malformed percent escapes and unknown ids are ignored safely once the Session list loads.
