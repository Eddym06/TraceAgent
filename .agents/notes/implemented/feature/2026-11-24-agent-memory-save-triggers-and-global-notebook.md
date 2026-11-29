# Agent Note: Agent memory save triggers, global notebook, and one-time reminder

Status: implemented

## Problem

Across 245 recorded sessions, `memory_remember` was called 0 times, `memory_list` once, and `memory_forget` never, although the tools were available in 172 of them. The only guidance was one conditional line in the tool bullet: save when the user shares a standing preference. Sessions are mostly autonomous tasks, so the condition almost never held. With an empty notebook the model never saw the feature work, and nothing prompted it at the end of a turn. There was also one notebook per workspace, so a user preference or a fact about the user's machine had to be rewritten in every project.

## Decision

- **Prompt section.** `memoryBlock` in `packages/preset/agent-presets/src/persona.ts` adds a `# Memory` section to all four modes when `memory_remember` is visible. It names the two notebooks and tells the model to decide for itself what a later session would need. Triggers: "remember"-style phrases or repetition by the user, corrections and confirmed approaches, facts the repository does not show, proposals the user made, and the model's own ruled-out dead ends. It lists what not to save, gives examples, and tells the model to check the shown notes before duplicating.
- **Two notebooks.** `memory_remember` takes `scope: "workspace" | "global"` (default workspace). The global notebook is stored in the existing table under `GLOBAL_MEMORY_SCOPE`, a scope string that starts with NUL and so cannot equal a `header.cwd`; no schema version changes. `memory_list` returns both, each entry tagged with its `scope`. `memory_forget` and `memory_remember` with `id` look in the workspace notebook, then the global one. Both notebooks are injected at turn 1 step 1 in separate blocks, with one digest covering both.
- **Visible confirmation.** A successful `memory_remember` returns the JSON entry as the first block and a second text block instructing the model to tell the user in one line what it saved and in which notebook, and that they can ask it to forget the entry. The undo is conversational (`memory_forget`), not a UI control.
- **One-time reminder.** At step 1 of turn `reminderAfterTurns` (config, default 3, `0` off), a root agent that has not completed a `memory_remember` receives a plugin-sourced `[MEMORY REMINDER]` notice in the session log. Saving, or receiving the notice, ends it for that agent.

## Alternatives considered

**A longer instruction only.** It still gives no end-of-turn trigger and nothing the model can observe working; the reminder and the confirmation cover those two gaps.

**Saving automatically by a background extractor.** A second model call per turn would cost tokens on every session and write notes the user never saw. Rejected for now: the model already has the context, and the confirmation line keeps writes visible.

**A separate global store or a new table column.** A reserved scope string reuses the table, the capacity cap, and the tools with no schema bump. A separate store would duplicate all three.

**Reminding every turn.** It trains the model to ignore the notice and spends tokens each turn.

**An Undo button in the UI.** Not built: the owner judged the conversational undo sufficient.

## Consequences

The model is told when to save and can keep user-wide facts once, at the cost of roughly 450 tokens of persona text per session for modes that expose the memory tools and a few dozen more for the reminder. Whether saving frequency actually rises has not been measured: no recorded-session snapshot covers memory, because the snapshot profiles do not mount `agent-memory` and refreshing a snapshot needs a key and a POSIX host. Nothing prevents the model from filing a global fact in the workspace notebook or the reverse; the prompt's reach question is the only guard. A poisoned or wrong note persists until someone asks the model to forget it. Each notebook holds 40 entries.
