# Agent Note: an emptied assistant step stays published and hides

Status: implemented

## Problem

During a turn with a retry the client logged `conversation Definition "assistant-step" withdrew materialized target "chat"` and the Session event feed subscriber failed, so that update did not reach the open conversation. `assistantDefinition` hid a published step only after an `llm/retry` event had reset it. When the first chunk of another attempt replaced the visible block first (a block that starts over, a tool call at the same index, or a block that ends empty), the step had no visible content, no reset, and returned no node. The assembler rejects a published node that disappears.

## Decision

A step publishes no node until it has shown content. After that it always returns its node, hidden while it has nothing visible. The `hidden` flag that recorded the retry reset is removed, because the published node already carries that fact.

## Alternatives considered

**Accept a withdrawn node in the assembler.** Rejected: view builders keep position and navigation state by key, and the rule finds definitions that lose a node by mistake.

**Emit the retry event earlier.** Rejected: a provider may restart a block without any retry, and the client must accept any chunk order the log can hold.

## Consequences

A search over 6,000 short random event sequences found this failure in more than ten minimal forms before the change and none after it. Three of them are now unit cases.
