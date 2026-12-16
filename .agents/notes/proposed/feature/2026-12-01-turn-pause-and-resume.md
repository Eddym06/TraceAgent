# Agent Note: Pausing and resuming an open turn

Status: proposed

## Problem

A running turn can only be stopped. `ClientSession.stop()` cancels the current model stream and the whole turn ends: its queued input, its plan, and its place in the conversation are lost, so a person who wants the agent to hold still — to read what it produced, to answer a colleague, to fix one file by hand — has to interrupt it and start again.

Stopping is too strong for that, and ignoring the run is not an option either: the turn keeps spending tokens and editing the workspace.

## Proposal

A turn gains a **pause** state. Pausing asks the loop to stop before the next step; resuming continues the same durable turn, with the same input, step numbering, and context.

### Where a pause applies

A pause takes effect at the step boundary, after the last tool result of the current step is settled and before the next step is claimed. Three consequences define the semantics:

- **Never mid-tool.** The pause wait begins after `tools/*` settles for every call of the step; no tool is left half-executed and no approval is abandoned.
- **Never mid-stream.** A pause requested while the assistant stream is open applies only after the stream settles into `assistant/message` (or `assistant/attempt`), so a partial reply is never committed by pausing.
- **A pause never ends the turn.** `agent/turn-stopping` does not run, `turn/end` is not appended, and the turn's workspace checkpoint and step counters stay open.

`packages/core/agent-loop/src/agent.ts` owns this: the loop already decides after `step/end` whether another step is owed, and that decision gains a paused check that awaits resume. Changing the loop means [docs/architecture.md](../../../../docs/architecture.md#turn-flow) gains the pause rows and a sentence on the boundary rule in the same change.

### The durable events

Two members join `SessionEventMap` in `packages/core/agent/src/types.ts`, appended by the loop at the boundary they describe:

- `turn/paused` — `{ turn, step, reason }`, where `reason` is `'user'` or `'policy'`.
- `turn/resumed` — `{ turn, step, reason }`, where `reason` is `'user'` or `'restart-unknown'` only when a resume follows a process that no longer held the pause.

Both carry `@mode` and per-field `@param` JSDoc like every other map member. Both are `ignorable: true`: a build that does not know the type reconstructs exactly the same model history and turn boundaries, because pausing adds no model-visible input and moves no message. `SESSION_FORMAT_VERSION` is not bumped: no envelope field, event shape, or ordering rule changes.

### The control surface

The pause state belongs to the loop instance, keyed by session, and is reached through the same surface that already owns `stop`: the session controller's client session, over a typed Typert remote method.

- `sessions.pause(sessionId, { reason })` — sets the pause for the open turn and resolves once the loop records it, or immediately with `accepted: false` when no turn is open.
- `sessions.resume(sessionId)` — clears it and wakes the loop.
- A live `agent/paused` event on the agent event map carries `{ agent, turn, paused }` so a UI can show the state without polling the log.

A session that is stopped while paused behaves exactly as a stopped session does today: the turn ends interrupted, and the pause is cleared with it.

### Reload and restart

- **Reloading the page** re-reads the log: the last durable fact of the open turn is `turn/paused`, so the composer shows Paused and Resume stays available.
- **Restarting the server while a turn is paused** ends that turn. The loop instance that held the pause is gone, and a paused turn left open would otherwise strand the session. Startup repair appends the interrupted `turn/end` the JSONL provider already inserts for an unrepaired tail, the pause is not restored, and `turn/resumed` is never appended for it. The next input opens a new turn.
- Resume therefore requires a live paused turn; a client that asks to resume a session with no open turn receives `accepted: false` rather than a fabricated turn.

### UI

The composer's Stop control becomes a pair: **Pause** while a turn runs and unpaused, **Resume** while it is paused, with Stop beside both. The live activity pill (`LiveActivityStatus`) shows a paused label instead of the working narration. Every string is a locale-owned dictionary entry in English and Spanish, and the shortcut is registered with the existing keymap so it appears in the command list.

### SDK and ACP

The TypeScript SDK projects the two new session events and exposes `pause`/`resume` on its session API; `snapshots/sdk/` expected outputs and the Python runtime expectations under `scripts/snapshots/python-sdk-single-exe/` update in the same change. ACP has no pause verb in its protocol version: the ACP server maps nothing onto it and its capabilities object is unchanged, which is recorded here so the omission is deliberate rather than forgotten.

### Testing

- Loop unit coverage in `packages/core/agent-loop/tests/`: a pause during a stream settles the stream first; a pause during a tool waits for the tool; resume continues step numbering, keeps the pending inbox, and appends `turn/resumed`; a stop while paused ends the turn interrupted.
- Controller coverage in `packages/api/session-controller/tests/`: `pause`/`resume` business failures land in the existing prompt-error path with `op: 'pause'`, and a resume on a session with no open turn is rejected without a turn.
- One keyless recorded session in `snapshots/session/` whose transcript pauses between steps and resumes, plus a Web rendering that shows the paused pill.
- A real-API e2e run when `DEEPSEEK_API_KEY` is present: pause after the first tool result, resume, and assert the turn completes with one `turn/start`.

## Alternatives considered

- **Pause as an inbox hold instead of a loop state.** Rejected: an inbox hold can be expressed today by not sending input, and it does not stop a turn that is already running.
- **Pause as `agent/pre-step` rejecting the next step and closing the turn.** Rejected: it ends the durable turn, which is exactly what the user does not want.
- **Cancel the stream and resume by replaying the request.** Rejected: it spends the tokens twice and can commit a different prefix than the one the user paused on.
- **Treat a pause as a new turn with a continuation prompt.** Rejected: it changes the model-visible history and the turn boundary, so a paused-and-resumed run would no longer be one turn.
- **Require `SESSION_FORMAT_VERSION` 4 for the new events.** Rejected: no reader reconstructs a different history without them, and the version exists for structural changes.
- **Auto-resume a paused turn after a server restart.** Rejected: the pause was a human decision that the restart did not reaffirm, and an auto-resume spends tokens nobody asked for.
- **Add the pause verb to ACP.** Rejected: the protocol version in use has no pause verb, and inventing a private extension would break the automation-only contract.

## Acceptance criteria

- Pausing during a step applies at the end of that step: the log shows `step/end`, then `turn/paused`, then `turn/resumed`, then `step/start` for the next step.
- A turn paused across a page reload still reads as paused and can be resumed from the UI.
- A turn paused across a server restart ends interrupted, and the session accepts new input.
- Stop while paused ends the turn with the same behavior as Stop today.
- The UI shows Pause/Resume beside Stop, the paused pill, the shortcut, and both languages; `verify-client-ui-i18n` passes.
- `pnpm run test:snapshot` gains the pause scenario; both SDK projections and the generated catalogs are current.

## Risks

- A long pause holds the session's workspace lease and checkpoint open. The pause therefore records a reason and the UI says how long it has been paused; an owner-gated `pauseTimeoutMs` is deferred until a real deployment needs one.
- A paused turn keeps its model route and credentials warm in memory; the loop must not hold a prepared call across the pause, only the request it will rebuild.
- Every consumer that enumerates `SessionEventMap` (transcripts, telemetry, compaction, SDK projections) must tolerate the two new events without treating them as steps.
