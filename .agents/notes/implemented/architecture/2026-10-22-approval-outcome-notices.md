# Agent Note: denied approvals leave a visible outcome notice

Status: implemented

## Problem

An approval request that was rejected, cancelled, or left unanswered removed the composer panel and left only the model-facing escalation text. The person could not tell from the conversation that the tool had been stopped, or which of the three outcomes had happened, once the panel disappeared. Compact transcript mode also folded every in-turn row into the Turn process disclosure, so a durable receipt would have been hidden with the other process rows.

## Decision

Denied approvals become a client-rendered Chat notice derived from the audit pair already in the session log.

- **The notice folds `approval/asked` and `approval/decided`.** A new `approval-decision` Conversation Node Definition matches the request start and decision update, keeps the Tool name and optional call id, and anchors at the decision `seq`. `allowed-once` produces no Node because the Tool row already shows the execution.
- **The three denial outcomes have distinct copy.** Rejected, cancelled, and unavailable notices say what happened and that the Tool did not run with the requested access. The approval panel also states the consequence beside the Reject action before the person chooses.
- **A generic Chat flag keeps the notice out of compact Turn folding.** `ChatConversationViewNode` gains optional `processIndependent`; `ChatNodeSeat` treats a node with that flag as foldable-never. The flag lives on the Node rather than in `TURN_PROCESS_INDEPENDENT_KINDS`, so a feature can opt out without teaching the cross-feature turn-process list about its kind.
- **`ui-approval` owns its correlated detail renderer.** `conversation.approval.detail` was declared and rendered by `ui-approval` but filled by `ui-chat`. The filler moved to `ui-approval`, which now imports `ui-chat` types for the Chat selector, and `ui-chat` no longer depends on `ui-approval`. This removes the project-reference direction that would otherwise cycle, and keeps one feature's panel and its slot filler together.

The model-facing escalation messages and `SESSION_FORMAT_VERSION` do not change. The notice is a second reading of existing log events, so replay produces the same receipt without a new event type or a format migration.

## Alternatives considered

- **Rewrite the model-facing escalation strings to name the denial.** Rejected: ACP escalation snapshots and session fixtures pin those strings, and re-recording requires an API key and a POSIX host that are not available here.
- **Append a new `approval/outcome` event.** Rejected: `approval/asked` plus `approval/decided` already record the outcome, and a second event would create two authorities for the same decision.
- **Add `approval-decision` to `TURN_PROCESS_INDEPENDENT_KINDS`.** Rejected: that list is the Turn-process projector's domain, and every new business kind would have to edit it. The Node flag keeps the decision local to the Definition that builds it.
- **Render the outcome inside the Tool result row.** Rejected: a rejected request may never produce a Tool result, and the row does not exist when the request is cancelled before a call is recorded.
- **Keep the detail filler in `ui-chat` and duplicate the slot types.** Rejected: duplicated slot declarations drift, and bypassing the type graph would hide the dependency rather than resolve it.

## Consequences

The conversation now keeps a localized receipt for each denied approval, including after the panel closes and inside compact mode. Replay and two attached clients derive the same notice from the log. The panel tells the person the consequence before they reject.

`ui-chat` loses one slot contribution and its `ui-approval` package edge; `ui-approval` gains the detail renderer, the outcome Definition, and its renderer. Tests cover each denial outcome, the allowed-once suppression, the pre-decision and wrong-event branches, the process-independent fold exception, the moved detail renderer, and plugin disposal. `verify-client-ui-i18n` remains red only on hardcoded copy in untouched files.
