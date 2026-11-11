# Agent Note: A dedicated mobile presentation for the web shell

Status: proposed

## Problem

The web shell is a three-column desktop frame. On a 390 px phone it collapses the
sidebar to a 56 px rail, keeps a 400 px center minimum, and never gives the right
panel a track, so that panel draws over the center. The only width-independent
media queries in the client are for reduced motion. The phone also loads
desktop-only surfaces — terminal, MCP, skills, plugin inventory, inspectors,
split panes — that are either noise or a safety liability on a device that is
held in one hand.

Squeezing the desktop frame further cannot fix this: the phone needs a different
information architecture, not narrower columns.

## Proposal

Add a **mobile presentation mode** to the same shell, chosen by viewport or by
`?view=mobile`, instead of a second product. One slot tree, one RPC surface, one
session authority. Panels declare whether they have a mobile presentation; a
panel without one does not mount in this mode.

### Screens

1. **Sessions** — the sidebar becomes a drawer: title, workspace, last activity,
   search, new session.
2. **Conversation** — messages full width, streaming replies, code blocks with
   horizontal scroll and copy, activity collapsed into one row. The overview is
   a compact chip row above the conversation (the same
   `conversation.session.overview` rows, rendered as chips); tapping one opens
   its tab in a fullscreen sheet. The composer stays at the bottom.
3. **Sheets** — Files and Review (the document viewer, read-only), Context,
   Background Tasks, and the MCP & Skills catalog all open over the phone from
   their chip. Settings stays in the drawer's footer, where the desktop keeps it.

Navigation is a stack: sessions → conversation, with a top bar (menu, title).
No bottom tab bar with five sections.

### Deliberately absent on mobile

- Terminal. A phone is the wrong input surface for it, and keeping shell access
  off the most easily lost device is also a safety decision.
- MCP, skills, plugin inventory, inspector, memory settings.
- Split panes, multiple document tabs, dockkit drag and fullscreen controls.
- Editable diffs; read-only.
- Animated backdrops and drift.

### Required on mobile

- **Approvals and user questions.** They block execution; a phone that cannot
  answer them leaves the session stuck.
- **The overview.** The user reads session counts and states from the phone.
- **Files.** The document viewer is part of the flow, not a desktop extra.
- **Subagents.** The session header's lineage control already lists the direct
  children with state, token counts, and elapsed time, and it opens a child
  session; the phone keeps it instead of gaining a second composer surface.
- **QR scanner.** Deferred; see [Decisions](#decisions). Pairing is initiated on
  the desktop, which shows both a link and a QR that any phone camera opens.
- **PWA.** Manifest, icons, theme color, `display: standalone`, safe-area
  insets, `100dvh`. No service worker in the first version: caching a UI that
  can run shell commands is a liability, and offline is not a goal.
- **Touch.** 36 px chips and 40 px sheet controls, no hover-only affordance, the
  frame following `visualViewport` while the keyboard is up, and the back
  gesture closing the open overlay instead of the app.

### Implementation shape

- `packages/client/ui-layout` gains a mobile frame beside the column frame;
  `computeColumns` and the drag handles stay desktop-only.
- The chosen presentation is published as `data-presentation="mobile|desktop"`
  on the document element, so a panel outside the layout declares its own mobile
  behaviour in its own stylesheet instead of the layout knowing about it.
- The layout mounts every slot in both presentations: the right panel keeps its
  slot and becomes a fixed fullscreen sheet, which is how Files, Review, Context
  and Background Tasks stay one implementation.
- `isMobilePresentation(viewport, search)` selects by frame width and accepts
  `?view=mobile` and `?view=desktop` as explicit overrides.
- Tests gain a 390×844 lane beside the desktop one.

### Phases

1. Mobile frame, drawer, conversation, composer. Landed.
2. Overview chips, fullscreen panel sheet, terminal row hidden. Landed.
3. PWA: manifest, icons, safe-area insets, `100dvh`, no pull-to-refresh. Landed.
4. Touch and keyboard polish: back closes the open overlay, the frame follows
   the visual viewport, larger chips and sheet controls. Landed.
5. Camera scanner. Deferred, see [Decisions](#decisions).

## Alternatives considered

**Responsive squeeze only.** Rejected: it keeps desktop-only surfaces reachable
and cannot change the density or the navigation depth a phone needs.

**A separate `/m` application.** Rejected for maintenance: two shells duplicate
slot wiring, session binding, and every future panel. A mode keeps one tree.

**A native application.** Rejected for scope; the web app already speaks the
same API, and a store build adds a release channel with no security gain.

## Acceptance criteria

- At 390×844 the conversation is full width with no page-level scroll, and the
  composer stays visible above the fold; the sidebar opens as a drawer and the
  right panel as a fullscreen sheet.
- The terminal drops its Overview row, which is the only way into its tab, so
  the phone cannot reach a shell prompt.
- The overview chip row appears above the conversation and opens its sheet.
- Files and Review open from their chip as a fullscreen sheet, read-only.
- The session header's lineage control lists the direct subagents and opens a
  child session.
- An approval or user question raised while the phone is connected can be
  answered from the phone.
- The PWA installs with no manifest or installability errors, launches
  standalone, respects safe-area insets, and keeps the composer above the
  keyboard.
- The desktop frame at 1440×900 is unchanged with the mode off.

## Risks

- Two presentations can drift: a panel updated on desktop may not be audited for
  mobile. The per-panel opt-in flag is the guard.
- The viewport-selected mode can surprise a desktop window resized narrow;
  `?view=desktop` must stay an explicit override.
- A PWA without a service worker still caches via the HTTP layer; asset caching
  policy must not serve a stale bundle after an update.
- Hiding the terminal is a product decision that some technical users will miss;
  the note records it as intentional.

## Decisions

- The mode selects by frame width with `?view=mobile|desktop` as an explicit
  override, so a narrow desktop window can be pinned back to columns.
- Diffs and file contents are read-only on the phone; no editing surface is
  reachable from mobile.
- Pairing stays desktop to phone. A second phone pairing a phone adds a trust
  chain with no origin to anchor it.
- **No in-app scanner.** The one place a phone needs one is an unauthenticated
  entry point: a device with no cookie gets a 401 and never loads the shell, so
  an authenticated scanner could not reach it. That page would accept a login
  token decoded from an arbitrary QR, which is a new anonymous surface guarding
  the same origin the token grants, and it would work only where
  `BarcodeDetector` exists — Android Chrome, not iOS Safari. The native camera
  already performs the same exchange against the QR the desktop shows, so the
  scanner is deferred until an origin that makes the trade worth it exists.
- The back gesture closes the open overlay through one pushed history entry
  rather than a router: the shell has no routes, and an installed window that
  exits on back while a sheet is open loses the session it was showing.
