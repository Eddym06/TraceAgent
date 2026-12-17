# Agent Note: The mode menu sets each mode's access level and the composer seats the workspace

Status: implemented

## Problem

The composer carried two separate pickers: a mode menu (Agent, Plan, Manual) and an access menu (`PermissionSelect`) that set the sandbox for the whole session. The chosen mode was also repeated as a chip beside the session title and beside the empty-session workspace selector. The owner asked for one surface instead:

- The mode menu lists Agent, Plan and Creator. Manual had replaced Creator in the menu by mistake.
- Every mode except Creator gets a small access picker under it: Full Access, Semi Access or Sandbox. The pick is made in the mode menu, applies to that mode in every session, and shows beside the mode name ("Agent · Full Access").
- Semi Access asks only before calls that need the user's attention and before the user's confirm-before rules. Full Access asks only before those rules.
- The turn limit moves under Customize instructions.
- The access menu goes away for good, and the workspace selector takes its place in the composer.
- The mode chips beside the title and the workspace selector go away.
- The default access is Sandbox.

## Decision

- `packages/interaction/permission-presets` gives a preset an `asks` scope (`all`, `risky`, `rules`). `risky` keeps the question only for high-risk calls (`riskyCallReason`) and the confirm-before rules; `rules` keeps it only for the rules. `packages/bundle/base/cordis.patch.yml` adds the `semi-access` and `full-access` presets, both on `danger-full-access` with `approval: ask`. The service exposes `applyLive` and an `InitialPresetProvider` hook so another plugin can choose the preset a fresh session starts on.
- `packages/preset/agent-presets` stores an `access` map in its settings, keyed by mode id, with `DEFAULT_MODE_ACCESS` = Sandbox (`workspace-write`). It applies the mode's access when a session swaps mode, provides the initial preset for a fresh session, and offers a `setAccess` Remote that saves the choice and applies it to the running session when that session runs the same mode. Recorded and configured mode ids pass through `LEGACY_PRESETS` first (`runningMode`), so a session or config that still names a retired id such as `standard` gets the access of its replacement instead of none.
- `ModeSelect.tsx` (ui-agent-preset) is the one picker. Its trigger reads "Agent · Sandbox"; its panel lists the modes, an access radio group under each mode except Creator, Customize instructions, and the turn limit (`TurnLimitsModal.tsx`). Manual is listed only while the session still runs it. A refused switch shows the host's reason beside the trigger, and Escape closes the panel from the trigger too.
- `AgentPresetSeat`, `AgentPresetLabel` and `PermissionSelect` are deleted. The composer bar takes a `workspace` slot that holds the workspace selector, and the hero no longer renders a mode chip.
- The Settings default-permission picker (ui-permission-presets `PermissionRow.tsx`) now governs only presets outside the mode menu, so it hides `semi-access` and `full-access` unless one of them is already the default.

## Alternatives considered

**Keep one session-wide access level and only move the picker into the mode menu.** Rejected: the owner asked for the access to belong to the mode and persist for it in every session.

**Store access per session instead of per mode.** Rejected for the same reason; a new session would start on Sandbox even after the user had picked Full Access for that mode.

**Make Full Access skip every question.** Rejected: the owner said the user's confirm-before rules apply in Full Access too.

## Consequences

A new session starts in Sandbox unless the user picked another access for its mode. Existing configs that name the retired default `standard` keep working through the legacy map; the web test scaffold now names `agent`. Creator has no access picker and follows the Settings default. Unit coverage: `packages/preset/agent-presets/tests/mode-access.spec.ts`, `packages/interaction/permission-presets/tests/access-scopes.spec.ts`, `packages/client/ui-agent-preset/tests/mode-select.client.spec.tsx` and `turn-limits.client.spec.tsx`; the web lane pins the menu in `apps/web/tests/agent-preset-selection.e2e.ts`.
