# Agent Note: Empty undo offer, English approval reason, shell theme, and a stranded clock

Status: implemented

## Problem

Seen while running the desktop app: "Undo changes" was offered on turns that had recorded no file and only answered "Nothing to undo"; the confirmation rules' reason showed in English on a Spanish page; the plugin manager and startup windows followed the operating system's theme while the application used another; and on a narrow column the turn's clock wrapped to a line of its own.

## Decision

- `TurnUndoState` carries `empty: true` when a turn sealed with no journal entry, and the turn footer omits the undo action for it. An unfinished turn carries no mark, so it keeps the action.
- A fixed confirmation reason carries a `reasonCode` beside its English `reason`, through `PreToolDecision` and `ApprovalRequest`; the approval panel translates the codes it knows and shows any other reason as written. The code is not logged, and the logged reason is unchanged.
- The application page posts its theme to `/_ta/theme`, the main process sets `nativeTheme.themeSource` from it, and keeps it in the user-data directory so the startup window opens in it.
- Usage, run time, and clock form one wrapping unit.

## Alternatives considered

**Translate the Host's sentence in the Client by matching its text.** It couples the panel to wording another package owns.

**Read the theme from the settings file in the main process.** The setting lives in the Host's data home and changes while the shell runs; the page already knows the resolved value.

**Count journal entries in the state.** Only "none" is needed, and a number would change every recorded turn.

## Consequences

Turns recorded before this change carry no `empty` mark and keep offering the undo. A turn whose only changes the journal could not see (excluded directories, a terminal comparison that did not run) no longer offers an undo that could not have restored them.

## Testing

`change-journal.spec.ts`, `workspace-mode.client.spec.tsx`, `ui-approval.client.spec.tsx`. Checked in the desktop app: a rejected `git push` showed the Spanish reason and no undo action, the plugin window opened light under a light application, and the clock stayed with the usage figures at 880 px.
