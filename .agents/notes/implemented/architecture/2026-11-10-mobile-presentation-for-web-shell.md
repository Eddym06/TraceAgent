# Agent Note: A dedicated mobile presentation for the web shell

Status: implemented

## Problem

The web shell was a three-column desktop frame. On a 390 px phone it collapsed the sidebar to a 56 px rail, kept a 400 px center minimum, and never gave the right panel a track, so that panel drew over the center. The only width-independent media queries in the client were for reduced motion. The phone also loaded desktop-only surfaces — terminal, MCP, skills, plugin inventory, inspectors, split panes — that are either noise or a safety liability on a device that is held in one hand.

Squeezing the desktop frame further cannot fix this: the phone needs a different information architecture, not narrower columns.

## Decision

The same shell carries a **mobile presentation**, chosen by frame width or pinned by `?view=mobile` / `?view=desktop`, instead of a second product. One slot tree, one RPC surface, one session authority.

### Screens

1. **Sessions** — the sidebar becomes a drawer: title, workspace, last activity, search, new session.
2. **Conversation** — messages full width, streaming replies, code blocks with horizontal scroll and copy, activity collapsed into one row. The overview is a compact chip row above the conversation (the same `conversation.session.overview` rows, rendered as chips); tapping one opens its tab in a fullscreen sheet. The composer stays at the bottom.
3. **Sheets** — Files and Review (the document viewer, read-only), Context, Background Tasks, and the MCP & Skills catalog all open over the phone from their chip. Settings stays in the drawer's footer, where the desktop keeps it.

Navigation is a stack: sessions → conversation, with a top bar (menu, title). No bottom tab bar with five sections.

### Deliberately absent on mobile

- Terminal. A phone is the wrong input surface for it, and keeping shell access off the most easily lost device is also a safety decision. The Overview row is the only way into the tab, so `ui-sidebar-terminal` hides that row.
- MCP, skills, plugin inventory, inspector, memory settings live in the right panel's tabs, which the phone reaches only through the Overview sheet.
- Split panes, multiple document tabs, dockkit drag and fullscreen controls.
- Editable diffs; read-only.
- Animated backdrops and drift.

### Required on mobile

- **Approvals and user questions.** They block execution; a phone that cannot answer them leaves the session stuck.
- **The overview.** The user reads session counts and states from the phone.
- **Files.** The document viewer is part of the flow, not a desktop extra.
- **Subagents.** The session header's lineage control already lists the direct children with state, token counts, and elapsed time, and it opens a child session; the phone keeps it instead of gaining a second composer surface.
- **PWA.** Manifest, icons, theme color, `display: standalone`, safe-area insets, `100dvh`. No service worker: caching a UI that can run shell commands is a liability, and offline is not a goal.
- **Touch.** 36 px chips and 40 px sheet controls, no hover-only affordance, the frame following `visualViewport` while the keyboard is up, and the back gesture closing the open overlay instead of the app.

### Implementation shape

- `packages/client/ui-layout` carries a mobile frame beside the column frame; `computeColumns` and the drag handles stay desktop-only.
- The chosen presentation is published as `data-presentation="mobile|desktop"` on the document element, so a package outside the layout declares its own mobile behaviour in its own stylesheet instead of the layout knowing about it. `ui-sidebar-right` restyles the Overview into the chip strip and the panel into the sheet; `ui-conversation` stacks the strip over the session header and wraps that header; `ui-sidebar-terminal` drops its row.
- The layout mounts every slot in both presentations: the right panel keeps its slot and becomes a fixed fullscreen sheet, which is how Files, Review, Context and Background Tasks stay one implementation.
- `isMobilePresentation(viewport, search)` selects by frame width and accepts `?view=mobile` and `?view=desktop` as explicit overrides.
- `packages/client/web` and `apps/web` own the install surface: the manifest, the 192/512 and maskable icons, `viewport-fit=cover`, the `100dvh` mount heights, and `overscroll-behavior-y: none`.
- Tests cover a 390×844 lane beside the desktop one, including the pushed history entry and the visual-viewport property.

## Alternatives considered

**Responsive squeeze only.** Rejected: it keeps desktop-only surfaces reachable and cannot change the density or the navigation depth a phone needs.

**A separate `/m` application.** Rejected for maintenance: two shells duplicate slot wiring, session binding, and every future panel. A mode keeps one tree.

**A native application.** Rejected for scope; the web app already speaks the same API, and a store build adds a release channel with no security gain.

**An in-app camera scanner.** Rejected for now. The one place a phone needs one is an unauthenticated entry point: a device with no cookie gets a 401 and never loads the shell, so an authenticated scanner could not reach it. That page would accept a login token decoded from an arbitrary QR, a new anonymous surface guarding the same origin the token grants, and it would work only where `BarcodeDetector` exists, which is Android Chrome and not iOS Safari. The native camera already performs the same exchange against the QR the desktop shows.

**A router for the mobile stack.** Rejected: the shell has no routes. One pushed history entry per open overlay is enough for the back gesture to close it instead of exiting the installed window.

## Consequences

- Two presentations can drift: a panel updated on desktop may not be audited for mobile. Each package declaring its own `[data-presentation='mobile']` rule is the guard, and a package that adds none keeps its desktop behaviour.
- Hiding the terminal removes a surface some technical users will miss; the decision is deliberate and reversible by deleting one stylesheet rule.
- The mode selects by frame width, so a narrow desktop window becomes the phone presentation; `?view=desktop` pins the columns back.
- A PWA without a service worker still caches through the HTTP layer: the asset policy must not serve a stale bundle after an update.
- Diffs and file contents are read-only on the phone; no editing surface is reachable from mobile.
- Pairing stays desktop to phone. A second phone pairing a phone would add a trust chain with no origin to anchor it.
