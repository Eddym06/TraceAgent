# Agent Note: A next-step suggestion card the model offers after finishing

Status: implemented

## Problem

An agent that finishes a short or moderate task usually ends by asking the next question in prose: "Should I also write a tone-test sketch?". The user has to retype the answer as a fresh instruction, and the closing prose and the question blend into one block, so nothing marks what is a report and what is a choice. Reusing `ask_user_question` for this does not fit: that tool blocks the turn, keeps the composer taken over, and cancels its own wait when the user types something else, while the work here is already finished and nothing needs to wait.

## Decision

`propose_next_actions` is a new model-facing tool in `packages/interaction/tool-next-actions`. It records a question, an optional detail line, and one to three choices, then returns `{"shown":true}` immediately: no answer is awaited, and the turn closes with ordinary assistant output. Each choice carries a short `label` and a complete `prompt`; a choice marked `decline` sends nothing. Every limit (three actions, 240/500/48/1000 characters) rejects the call with a model-visible error instead of truncating.

The model decides whether to offer it at all. The persona names the tool only in an acting mode that can call it, and only as a closing choice for a task that has ended or paused with a follow-up the user owns: a task the agent is still working through has nothing to choose, and the tool is never a way to ask permission for a step the agent could take itself.

The Web half lives in `packages/client/ui-next-actions`. The offer is a **Chat Node**, not a Tool row: a `ConversationNodeDefinition` reads the recorded arguments and publishes a node with `processIndependent: true`, so compact mode's turn-process folding cannot hide it, and the `propose_next_actions` toolview is registered as an empty component so the raw row never duplicates the card. Picking a choice calls `send(prompt)` on the session's own conversation service (`ctx.sessions.scope(sessionId)` then `get('conversation')`), which is the same verb the composer uses, so the message is an ordinary queued turn. The card offers choices only while its turn is the newest in the Chat snapshot; a later turn renders the question and detail without choices, and dismissing shows a line that sends nothing.

## Alternatives considered

**Reuse `ask_user_question`.** Rejected: it pauses the tool call and the turn, holds the composer, and settles as `ASK_CANCELLED` when the user types instead of answering. A suggestion that has already closed its turn must not produce any of those states.

**A field on the final assistant message.** Rejected: it changes the message contract and the durable log for a presentation-only affordance, and the model would have to emit it as message content that every client must parse. A tool call is already logged, so the card derives from `tool/call` arguments and needs no new session event.

**A `conversation.chat.turnTail` entry.** Rejected: that chain takes the first selector that accepts the owner, so a turn that both produced files and offered a next step would render only one of them.

**Deriving the card from the closing prose.** Rejected: it makes the UI parse model text, which breaks the first time the model changes its format.

## Known limits

Nothing enforces one offer per turn: the description asks for it, and two calls render two cards. The pick outcome (sent, dismissed) is component state, so a reload shows the choices again while that turn is still the newest; the agent meanwhile has already answered the sent message. No recorded-session snapshot covers the card yet: the sandbox session that would record one needs a model key.

## Consequences

The model gets one more tool in the acting presets (`agent` and `creator`), which adds schema tokens to every request from those modes and shifts the prompt-cache prefix once. The Python and TypeScript SDK projections are untouched, because no `SessionEventMap` member was added: the card reads existing `tool/call` and `tool/result` events. The tool catalog, config catalog, module graph, client slot catalog, and both package maps were regenerated in the same change, and `apps/web/tests/shipped-composition.e2e.ts` plus the tool-catalog spec now list the new name.
