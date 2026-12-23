# Agent Note: Manual mode replaces Plan mode, and Full access is the default

Status: implemented

## Problem

The product owner removed Plan mode from TraceAgent and asked for a Manual mode that asks before using new tools or opening new sites, with Full access as the default, a short warning before the person starts, and a friendlier mode menu.

## Decision

- `packages/plan/plan-mode`, `packages/client/ui-plan`, the `plan` preset, the `/plan` command, the `exit_plan_mode` tool and the plan-review question presentation are deleted. `plan/mode` stays declared in `SessionEventMap` so recorded conversations still open, and a stored `plan` preset id reads as `agent`.
- `manual` is a switchable mode with `agent`'s catalog. `permission-presets` asks on the first use of each tool outside `manualFreeTools` and on the first visit to each host; see its README.
- `DEFAULT_MODE_ACCESS` is `full-access`. This supersedes the Sandbox default in [the mode menu note](2026-12-17-mode-menu-access-levels.md). A saved per-mode pick still wins.
- The first-run notice states what Full access allows and where to change it. The mode menu no longer asks a second confirmation.
- The menu shows one card per mode and one access control for the mode in use.

## Alternatives considered

**Keep Sandbox as the default.** Rejected by the owner: the agent stopped too often to be autonomous.

**Ask in Manual mode before every change.** Rejected: the owner asked for new tools and new sites, so repeated use of an allowed tool runs without a question. High-risk commands still ask.

**Let delegated subagents act in Manual mode.** Rejected: a subagent cannot ask, so it would skip the questions the mode exists for.

## Consequences

A new Agent session can change files and run commands anywhere on the machine without asking, apart from the confirm-before rules. In Manual mode, allowing the terminal once lets later ordinary commands run; only high-risk commands ask again.
