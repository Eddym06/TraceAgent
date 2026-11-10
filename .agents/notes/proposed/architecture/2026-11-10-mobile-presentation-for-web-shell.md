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

1. **Sessions** — title, workspace, last activity, and a status badge
   (running, waiting for approval). Search, new session.
2. **Conversation** — messages full width, streaming replies, code blocks with
   horizontal scroll and copy, activity collapsed into one row. The overview is
   a compact chip row above the conversation (the same
   `conversation.session.overview` rows, rendered as chips); tapping one opens
   its sheet. The composer is fixed at the bottom.
3. **More** — Files (the document viewer, single tab, fullscreen), Activity (the
   trajectory as a flat list), Settings (minimal), and this device with revoke.
   The QR scanner lives here.

Navigation is a stack: sessions → conversation, with a top bar (back, title,
menu). No bottom tab bar with five sections.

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
- **Subagents.** Presented as a strip of chips in the composer: one chip per
  live child with its state; tapping opens that child session. The desktop
  lineage header is not rendered; the read-only composer seat stays.
- **QR scanner.** Pairing is initiated on the desktop only. The phone gets a
  scanner that opens the camera, decodes the pairing URL, and navigates to it,
  so a phone can re-pair after clearing site data.
- **PWA.** Manifest, icons, theme color, `display: standalone`, safe-area
  insets, `100dvh`. No service worker in the first version: caching a UI that
  can run shell commands is a liability, and offline is not a goal.
- **Touch.** 44 px targets, no hover-only affordance, `visualViewport` keyboard
  handling, back gesture mapped to the stack.

### Implementation shape

- `packages/client/ui-layout` gains a mobile frame beside the column frame;
  `computeColumns` and the drag handles stay desktop-only.
- A panel declares a mobile presentation. The layout mounts only those panels in
  this mode, which makes "not on mobile" explicit instead of accidental.
- The web boot selects the mode from the viewport and the URL; `/m` forces it.
- Tests gain a 390×844 viewport lane beside the desktop one.

### Phases

1. Mobile frame, sessions list, conversation, composer. This is the slice that
   makes the phone usable.
2. More sheet: files, activity, overview chips, subagent chips.
3. PWA, QR scanner, touch and keyboard polish.

## Alternatives considered

**Responsive squeeze only.** Rejected: it keeps desktop-only surfaces reachable
and cannot change the density or the navigation depth a phone needs.

**A separate `/m` application.** Rejected for maintenance: two shells duplicate
slot wiring, session binding, and every future panel. A mode keeps one tree.

**A native application.** Rejected for scope; the web app already speaks the
same API, and a store build adds a release channel with no security gain.

## Acceptance criteria

- At 390×844 the conversation is full width with no page-level horizontal
  scroll; the sidebar opens as a drawer and the right panel as a fullscreen
  sheet.
- Terminal, MCP, skills, plugin inventory, inspector, and memory panels do not
  mount in mobile mode.
- The overview chip row appears above the conversation and opens its sheet.
- The Files viewer opens from More as a single fullscreen tab, and a document's
  Code view keeps its line numbers and copy.
- Subagent chips appear in the composer for live children and open the child
  session.
- An approval or user question raised while the phone is connected can be
  answered from the phone.
- The PWA installs, launches standalone, respects safe-area insets, and keeps
  the composer above the keyboard.
- The desktop frame at 1440×900 is unchanged with the mode off.

## Risks

- Two presentations can drift: a panel updated on desktop may not be audited for
  mobile. The per-panel opt-in flag is the guard.
- The viewport-selected mode can surprise a desktop window resized narrow; `/m`
  must stay an explicit override.
- A PWA without a service worker still caches via the HTTP layer; asset caching
  policy must not serve a stale bundle after an update.
- The camera scanner depends on `BarcodeDetector` or a fallback decoder, and
  camera permission can be denied; pairing must remain possible by pasting the
  link.
- Hiding the terminal is a product decision that some technical users will miss;
  the note records it as intentional.

## Open questions

- Should the mode auto-select from the viewport, or only from `/m`?
- Do mobile users need editable diffs, or is read-only enough?
- Should the mobile scanner also let one phone pair another phone, or is pairing
  always desktop to phone?
