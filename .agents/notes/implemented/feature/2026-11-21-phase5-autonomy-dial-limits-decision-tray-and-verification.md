# Agent Note: Phase 5 autonomy dial, turn limits, decision tray, and inferred verification

Status: implemented

## Problem

Operators lacked runtime controls to match oversight to action risk, cap open-ended turns by wall-clock time, step count, or USD cost before runaway spend, review simultaneous approvals from parallel child subagents in one queue, spot blocked goals and failed shell exit codes accurately after edits, or receive desktop alerts when approvals wait in an inactive tab or session. Putting pause/resume turn suspension, blocking-question multitasking, or a new model-reported `verification` event into `agent-loop` or `SESSION_FORMAT_VERSION` belongs to a separate loop/SDK phase.

## Decision

`packages/core/session` adds `NonSurfaceAppendOptions` (`{ ignorable?: true }`) so additive runtime telemetry stays backwards-readable by older clients without bumping `SESSION_FORMAT_VERSION`. `packages/interaction/user-approval` defines `RiskLevel`, `AutonomyLevel`, `ApprovalRecommendation`, `classifyApprovalRequest`, `setAutonomyLevel`, `'approval/autonomy'` with its `'approvalAutonomy'` projection, `autoApprovedBy` on `'approval/decided'`, and `Config.autonomy`. `packages/interaction/permission-presets` enforces the `stepwise` write/execute gate inside `tools/pre-execute`, bumps its `permissions` projection to `stateVersion: 3`, and registers `/autonomy` and `/limits` commands. `packages/guard/timeout-policy` configures optional `minutes`, `steps`, `usd`, `warnAt`, and `modelPricing`, folds `'guard/limits'`, `'request/header'`, `'turn/start'`, `'assistant/message'`, and `'turn/end'` per session via a `WeakMap`, reads dynamic `'ui-chat'` pricing when present, emits `'guard/limit-event'` once per warning or hard-stop threshold with `ignorable: true`, and stops exceeded turns at `agent/pre-step`, `tools/post-execute`, `agent/turn-stopping`, or `.unref()` timers via `cancel(..., { keepInbox: true })`. On the client, `packages/client/ui-conversation` extends `PermissionSelect` with the 3-level autonomy dial (`stepwise`, `guided`, `autonomous`), adds a `Limits…` `Modal` (`noValidate` form emitting `/limits …` and `/limits clear`), and caps `.composerStack` height at `42vh`; `packages/client/ui-approval` adds `ApprovalQueueStore` grouping descendant child sessions and `DecisionTray` with risk badges, checkpoint reversibility seals, recommendations, batch *Allow recommended* / *Reject all*, and `autoApprovedBy` chat notices; `packages/client/ui-chat` parses `[exit code: N]`, signal, and timeout markers in shell outputs, tracks per-category verification state with post-edit invalidation and an `"inferred from command"` label, and displays cumulative USD cost and a single warning/reached `LimitPill` via `turnLimitDefinition`; `packages/client/ui-goal` renders inline `blockedReason` when `goal.phase === 'blocked'`; `packages/client/ui-jobs` observes optional `uiSession.pendingInteractions` to fire deduplicated browser notifications for background approvals; and `packages/client/ui-trajectory` records auto-approved decisions and limit events as Trajectory notices via `trajectoryApprovalAutoDefinition` and `trajectoryLimitEventDefinition`.

## Alternatives considered

**Add pause/resume turn suspension, non-blocking questions, and a durable verification event inside `agent-loop`.** Rejected: changing `agent-loop` and `SESSION_FORMAT_VERSION` requires coordinating both TypeScript and Python SDK projections and recorded snapshots, which belongs to Phase 6.

**Enforce autonomy levels by hiding composer UI buttons without a host gate.** Rejected: access policy must execute inside the Host operation (`tools/pre-execute` and `user-approval` policy middleware) so non-browser callers and subagents obey the active autonomy mode.

**Emit notifications or persist limit warnings on every step above `warnAt`.** Rejected: emitting once per `(turn, metric, stage)` pair avoids transcript noise and toast fatigue while still halting cleanly if a counter reaches 100%.

## Consequences

Default sessions that never configure `/autonomy` beyond defaults or `/limits` emit no new session events, keeping existing logs and snapshots unchanged. Verification remains heuristic (`inferred from command`) and `DecisionTray` handles parallel approvals only (blocking questions remain single-turn until Phase 6 adds non-blocking loop suspension and Web Push).
