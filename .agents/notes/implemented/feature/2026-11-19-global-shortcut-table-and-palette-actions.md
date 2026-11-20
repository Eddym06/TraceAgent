# Agent Note: Single global shortcut table and real palette actions

Status: implemented

## Problem

`CommandPalette` rendered a hardcoded list of four shortcuts while `ConversationRoot` wired only `Ctrl+K` in an independent effect, allowing documentation and key handlers to drift. Session rows in the palette also closed the overlay without navigating to the selected Session.

## Decision

`packages/client/ui-conversation/src/client/skeleton/global-shortcuts.ts` defines `GLOBAL_SHORTCUTS` and `matchGlobalShortcut` as the single source for both the window `keydown` listener in `ConversationRoot.tsx` and the shortcut reference in `CommandPalette.tsx`. Handled shortcuts cover `Ctrl+K` (case-insensitive for Caps Lock), `Alt+N` (matched on `event.code === 'KeyN'` because `Alt+N` produces dead keys on macOS layouts) to open a new Session in the active Workspace, and `?` (ignored when focus is in an input, textarea, select, or `contenteditable` element) to open the palette; `Ctrl+F`, `Ctrl+Enter`, and `Esc` remain reference-only entries owned by search, composer, and overlays. `ConversationInjected` (`contract/slots.ts`, wired in `apply.ts`) exposes `openSession` so palette Session rows perform real navigation, and `CommandPalette.tsx` adds an Actions section for creating a new Session in the current Workspace.

## Alternatives considered

**Keep separate shortcut arrays in `CommandPalette` and `ConversationRoot`.** Rejected: the two lists had already diverged, and one table prevents unlisted or stale bindings.

**Match `Alt+N` on `event.key`.** Rejected: macOS Option/Alt key combinations emit composed characters rather than `'n'`.

## Consequences

Palette entries and shell keybindings share one definition with localized EN/ES labels, and selecting a Session in the palette navigates via the same handler as the sidebar.
