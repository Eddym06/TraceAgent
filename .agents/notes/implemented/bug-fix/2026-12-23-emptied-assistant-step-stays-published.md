# Agent Note: an emptied assistant step stays published and hides

Status: implemented

## Problem

During a turn with a retry the client logged `conversation Definition "assistant-step" withdrew materialized target "chat"`, and the same for `turn-process`. The Session event feed subscriber failed, so that update did not reach the open conversation, and each later update failed too until the step showed text again.

Two orders cause it. A connection cut settles the attempt without a message, which removes its live chunks: the step and the process row of the turn lose the only evidence they were built from. And the first chunk of another attempt can replace the visible block before any `llm/retry` event resets the step. In both, the Definitions returned no node for a key they had published, and the assembler rejects a published node that disappears.

## Decision

`absentChatNode` answers for a Chat Context with nothing to show: null when it never published a node, otherwise the published node, hidden. `assistant-step` and `turn-process` use it. The `hidden` flag of the step state, which recorded only the retry reset, is removed.

## Alternatives considered

**Accept a withdrawn node in the assembler.** Rejected: view builders keep position and navigation state by key, and the rule finds definitions that lose a node by mistake. Visibility also belongs to the Chat view, not to the engine.

**Emit the retry event earlier.** Rejected: an attempt can settle without a retry, for example when the turn is stopped.

## Consequences

A search over 32,000 random turns with live chunks, cut attempts, settlements, and retries found both failures before the change and none after it. The same search over the Trajectory definitions found no failure, so they are unchanged. The unit cases cover the cut attempt and the replaced block.
