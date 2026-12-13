# Agent Note: Desktop shell menus, links and updater polling

Status: implemented

## Problem

Reading the Electron main process and its two local renderer pages turned up ten defects that a desktop user meets without any special setup:

- macOS built an application menu with no Edit roles, so Cmd+C, Cmd+V, Cmd+Z and Cmd+A did nothing in text fields.
- Windows and Linux called `Menu.setApplicationMenu(null)`, which left the plugin manager and the update check with no entry point at all.
- `will-navigate` cancelled every navigation that was not the app scheme, so a plain `https://` link in the client did nothing instead of opening the system browser. Its `new URL()` call was unguarded.
- The window had no `backgroundColor`, so a dark-mode launch flashed white before the first paint.
- The packaged `/_ta/updater` GET started a release check on every call. The client polls it every 60 seconds from three surfaces, so an idle app asked the release server for a manifest every minute per surface.
- The POST handler parsed the body without a guard, so a malformed body rejected the protocol handler instead of answering 400.
- `apply` with no update available called `updates.install()` without handling its rejection. The main process logged an unhandled rejection, and the client saw `ok` and reloaded as if it were updating.
- The plugin manager's Update button used `window.prompt`, which Electron does not implement, so the button had no effect.
- Remove deleted a plugin on one click with no confirmation.
- The plugin window let the page title replace its localized window title.

The web client's update surfaces had their own defects:

- The host's `apply` answers `200` even when nothing applied (`dirty-worktree`, `apply-failed`), but the Restart to Update buttons in `OverviewControls` and `UpdateIsland` reloaded on any `200`. The window reloaded, the same button came back, and the reason was never shown.
- `UpdaterRow` left the auto-update toggle flipped when the host answered with an error status.
- `UpdateIsland` watched every DOM mutation of the page with a `MutationObserver` and ran a `querySelector` for each, which a streaming reply triggers many times a frame.
- The release-notes dialog made the app root inert without moving focus into the dialog, and a poll that answered before the host stored a dismissal reopened the notes just closed.
- The Spanish dictionaries showed the English "Restart to Update".

The startup page also still used the legacy blue `#4d6bfe`, and the plugin manager used OS system colors, so both looked unrelated to the graphite palette in `packages/client/ui-theme/src/styles/traceagent-tokens.css`.

## Decision

- Every platform gets an application menu: an application submenu (Plugins…, Check for Updates…, Quit), `editMenu`, a View menu with zoom and full screen, and `windowMenu`. `autoHideMenuBar` keeps the bar hidden on Windows and Linux until Alt.
- `openExternalUrl` opens only `http:`, `https:` and `mailto:` URLs and swallows parse failures. Both `setWindowOpenHandler` and `will-navigate` use it; `will-navigate` cancels anything it cannot parse.
- `BrowserWindow` starts with `backgroundColor` taken from `nativeTheme.shouldUseDarkColors`: the token canvas colors `#111318` (dark) and `#f3f4f7` (light).
- The packaged GET checks for updates only when the request carries `check=1` or no check has settled yet. Polls otherwise return the cached state.
- A POST whose body is not JSON answers 400 with `code: 'bad-request'`.
- `apply` answers 409 with `reason: 'no-update-available'` unless the update phase is `available`, `installing` or `ready`. The install promise's rejection is logged.
- The plugin manager edits a version in an inline form (input, Update, Cancel, Escape) and removes in two steps: the first click arms the button with a localized confirm label for four seconds. The window keeps its localized title by cancelling `page-title-updated`.
- The client reloads after an update only when the response says `apply.updated === true`. Otherwise the restart button stays, reads "Update failed" (localized), and carries the host's message as its title; `UpdaterRow` shows the same message. `UpdaterRow` restores the toggle when the host does not save it.
- `UpdateIsland` checks for the header corner at most once per animation frame, moves focus to the close button when the notes open and returns it when they close, and does not reopen notes for a file the user closed in this page load.
- The startup page, the plugin manager and the emergency page take their colors from the TraceAgent token palette, in light and dark. The startup spinner is an indeterminate trace bar that stops under reduced motion.

## Alternatives considered

- **Keeping `Menu.setApplicationMenu(null)` on Windows and Linux and adding buttons inside the client instead.** Rejected: the plugin manager exists to recover from a broken plugin, and a client that fails to load cannot show those buttons. The native menu works even then.
- **Debouncing the updater GET with a timer.** Rejected: one more timer to tear down, when the state the poll wants is already cached by the coordinator. An explicit `check=1` keeps the user's own check working.
- **A native dialog for the version input.** Rejected: Electron has no prompt dialog, and a custom modal window adds a preload and IPC channel for one text field.
- **One shared client helper for `apply`.** Rejected for now: `ui-sidebar-right` does not depend on `ui-settings-general`, and adding that edge for twenty lines would couple the header to Settings. Both surfaces read the same `apply.updated` field instead.
- **A confirmation dialog for Remove.** Rejected: an armed button keeps the action in place and needs no extra window; four seconds is long enough to read the label and short enough that a stray click later does not remove anything.

## Consequences

- Users on every platform reach the plugin manager and the update check from the menu, and the standard editing shortcuts work on macOS.
- An idle app stops hitting the release server every minute. A new release now shows up at the first check, at a user's explicit check, or at the next launch.
- The desktop shell pages share the client palette, but they keep their own copy of the color values, because they load before the client bundle. A palette change in the tokens file has to be mirrored in `apps/desktop/renderer/*.css` and `startup-document.ts` by hand.
- The visual changes are covered by the existing renderer text tests only. The plugin manager's empty state was later inspected in a real Electron window, and its populated list and the startup page in a browser with a stubbed preload bridge ([follow-up](2026-12-12-client-defects-found-by-running-the-desktop-app.md)).
