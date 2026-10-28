# Agent Note: composer access shortcuts

Status: implemented

## Problem

The Sandbox switch and the Access chip were pointer-only. Keyboard users could reach them by tabbing through the composer or opening the access menu, but changing confinement repeatedly during a session required leaving the editor, and there was no discoverable chord. The existing global shortcuts were Ctrl/Cmd+K for the command palette and Ctrl/Cmd+F for chat search; the composer keymap already owns Enter, Space, arrows, Escape, Tab, paste, and platform undo/redo. Any new gesture had to avoid those chords and the browser's own text-editing behavior.

## Decision

The mounted composer registers two window-level chords, both routed through the same `choose` path as the pointer controls:

- **Ctrl/Cmd+Alt+S toggles the Sandbox switch.** It selects `workspace-write` from Full access without a gate, and selects Full access from a confined mode through the existing risk acknowledgement. The host must offer `workspace-write`; otherwise the chord does nothing.
- **Ctrl/Cmd+Alt+M cycles the next host preset.** It walks the non-custom options in order, wraps at the end, and never selects `custom`. Cycling into Full access opens the acknowledgement instead of submitting.

The handler ignores repeats, shifted chords, unrelated keys, and events another handler already prevented. It also refuses while the composer is locked or busy, and while any `[role="dialog"]` is open, so a shortcut cannot change access behind a modal. `Ctrl/Cmd+Alt` does not overlap Ctrl/Cmd+K, Ctrl/Cmd+F, Ctrl/Cmd+Enter, or the Lexical undo/redo chords. Alt+Shift was avoided because it changes the keyboard layout on Windows and inserts characters on macOS.

The Access chip and Sandbox switch advertise their chords through `aria-keyshortcuts` and localized titles. The access menu enables `autoFocus`, so opening it and using the arrow keys and Enter is a complete keyboard path. Copy shows `Ctrl/Cmd` rather than detecting the platform. No session event or persisted preference records the chord itself; it is a client gesture over the existing permission command.

## Alternatives considered

- **Use Alt+Shift+S and Alt+Shift+M.** Rejected: Alt+Shift is the Windows input-layout chord and produces characters in macOS text fields, including the composer.
- **Bind per-preset chords such as Ctrl+Alt+1/2/3.** Rejected: host-provided presets are ordered dynamically, so a fixed number would not name a stable mode and would break with custom catalogs.
- **Only open the access menu from the keyboard.** Rejected: the menu already supports keyboard selection once focused; a chord that merely opens it leaves the common toggle and cycle actions slower than the pointer.
- **Handle the keys in the Lexical composer keymap.** Rejected: the keymap exists for editor gestures and deliberately falls through to Lexical defaults; these chords must work while focus is outside the editor, and the access controls already own the permission command.
- **Add a command-palette entry instead of chords.** Rejected: the palette requires Ctrl/Cmd+K and typing, which is slower than a direct gesture and does not meet the requested shortcut behavior.

## Consequences

A person can toggle confinement or advance the access mode without leaving the composer, and the Full access risk gate still applies to both pointer and keyboard paths. The handler is installed for the lifetime of the mounted composer and removed on unmount; it does nothing when the permission projection is absent. Tests cover both chords, the Full access gate, uppercase keys, locked and busy states, repeats, shifted and incomplete chords, prevented events, an unrelated dialog, hosts without `workspace-write`, and custom-only catalogs.
