# Agent Note: Agent working loop, finish gate and read-only explorer

Status: implemented

## Problem

The Agent persona was fourteen lines. It set identity, autonomy and safety rules, and it named `ask_user_question`, subagents, skills and MCP, but it did not describe how to work: no loop from understanding to a verified report, no guidance on choosing between overlapping tools, and nothing about how the environment treats a model (approvals, pruned results, compaction). The other three modes were poorer still. In one observed run of a four-part change the agent skipped planning, rewrote six whole files with `write` to rename one function, and ended with a long report that pasted its own code back. A single run of a model says little, which is why the evaluation bench exists; its results are recorded under Consequences.

Two further gaps sat in the harness. Nothing checked, at the end of a turn, that a model which changed files had run a check since. The per-edit `edit-validation` rolls a change back when a check fails, which is right for a check that must hold after every edit and wrong for a multi-file rename, whose intermediate states are broken. And a model that wanted a cheap read-only survey had only the general `subagent`, which can change files.

## Decision

**Persona.** `agent`, `ask`, `plan` and `creator` share one structure, adapted to each mode's access. Agent and Creator carry a working loop (understand, explore before acting, plan with `todo_write` when there are three or more steps, act in small steps, verify with the project's own checks, report briefly with `path:line` references and without repeating code), a short guide to choosing between tools (targeted edits over whole-file writes, `run_in_background` for long commands, independent calls in one turn, which subagent to use, what `memory_remember` and `schedule_create` are for), and a description of how the environment behaves. Ask and Plan get the same loop restricted to read-only work. The persona holds the loop and the choice between tools; each tool's own description and prompt section still hold its usage details, so no tool guidance is repeated.

**Finish gate.** `@eddym06/traceagent-verify-before-finish` listens to `tools/post-execute` and `agent/turn-stopping`. It records the paths a successful mutating call changed (ignoring previews, failed calls and prose documents) and whether a shell command matching a verification pattern ran after the last change. When the turn is about to end with unverified changes it steers one more step with a notice that asks for a check, or for an honest statement that none ran, and tells the model its last reply is already shown so it adds only what the check changed. It fires once per user turn, never blocks, and the four presets mount it.

**Explorer.** `subagent_explore` is a second instance of `tool-subagent` on the `spawn` provider with a persona for read-only research and an allow list of `read`, `read_image`, `read_document`, `grep`, `glob`, `ast_search`, `web_search` and `web_fetch`. It runs in the foreground by default and uses the subagent model the user selected. Every preset registers it, because a shipped mode is the `agent` preset plus its own mode surface.

**Glyph.** The hero glyph's timeline now starts at the first frame after mounting instead of waiting for the observer, and the shared frame clock keeps running for the other glyphs when one subscriber throws.

## Alternatives considered

**Per-edit validation by detecting the project's checks.** Rejected: `edit-validation` rolls back on failure, so a rename across several edits would be refused at its first, broken, intermediate state. The gate looks at the end of the turn, when the work is meant to be consistent.

**A section of guidance for every tool.** Rejected for `todo_write`, `memory_*` and `schedule_*`: their descriptions already carry detailed usage and are sent on every request. What was missing was when to choose them, which the persona now states.

**Making the gate block the turn.** Rejected: a model that cannot run a check (no tests, no permission) would loop. An advisory reminder with a bounded count costs at most one step.

**A shared prompt fragment injected into all presets.** Not built: the preset files are standalone, and a prompt-variable mechanism would add a registry for text that differs per mode anyway. The cost is that the loop text is duplicated across four YAML files.

**Detecting the repository's check commands in the reminder.** Deferred: the model usually already read the manifest, and the `hint` setting lets a deployment name its commands.

## Consequences

The Agent system prompt grows by about three thousand characters, a prefix that stays stable across turns and can be cached by the provider.

**What the bench showed.** The [evaluation bench](../testing/2026-11-02-agent-evaluation-bench.md) ran the seven tasks twice per variant on the headless profile with the same model: the previous persona, the new persona, and the new persona with the finish gate loaded. Every variant passed all fourteen runs, so the change did not break the agent. It also did not change how the agent works on these tasks: median steps were 7.5, 7.5 and 7, median tool calls 13.5, 14 and 13, median seconds 22, 21 and 21, and planning with `todo_write` was 17%, 17% and 25% of runs that changed files. The agent already verified after its last change in every run of every variant, so the gate never fired in the bench; it fired in a separate probe that told the agent not to run commands, where the model took one extra step and said plainly that nothing was verified. In the rename task all three variants still rewrote the files with `write`, including the new persona, which tells the model not to rewrite a whole file for a few lines: the small files made a full rewrite a reasonable choice, and the instruction did not change it. An earlier comparison of one run per persona showed planning and targeted edits only with the new persona, and the repeated runs show that was run-to-run variation.

So the evidence supports "no regression and no extra cost on these tasks", not "better results". The persona and the gate state intended behavior and remove a class of failure when it occurs; the bench does not yet contain a task where the previous persona fails, so it cannot show their benefit. The headless profile also lacks the browser, `ask_user_question`, memory and `subagent_explore`, so behavior that depends on them was not measured.

The gate costs one model step in the turns where it fires, and it fires on false positives: a program run to confirm behavior, or a custom check script with an unusual name, does not match a verification pattern, so the model answers once that it already verified. A deployment widens the patterns or the `hint` to remove those.

The explorer is only as read-only as its allow list: a tool added to the list later gains the child. Its allow list names only tools every shipped preset registers, because an unknown name fails child startup, so an optional tool such as `lsp` is left out.

The loop text lives in four preset files and in the Creator persona's custom paragraphs; a change to the loop is made in each. The snapshot lane records headless and web sessions through the shipped profiles, and re-recording them needs a provider key, so the recordings that include the Agent persona were not regenerated with this change.

**Workflow and Ralph are the model's call.** The tool descriptions and the agent and creator personas no longer say to use `workflow` or `ralph` only when the user asks; they give the situation (many independent units; an objective too large for one context that each round can check in the workspace) and leave the decision to the model. The expected system prompts and tool schemas were edited by hand with the same text, because the replay cannot be re-recorded without a key; the replay lane also fails on this branch for an unrelated reason (checkpoint `undo` fields in `turn/start`), so those edits are not validated by replay.

**Near-duplicate instruction files.** `agent-instructions` collapsed only siblings with identical trimmed content, so an `AGENTS.md` and a `CLAUDE.md` that differed by two lines (the SlydeCode project: 18,870 and 18,892 bytes) were both injected, about 38 KB per turn. A later sibling in the same directory is now dropped when at least `nearDuplicateThreshold` (default 0.98, `0` disables) of its distinct non-blank lines already appear in the retained siblings; the fast-path cache stores 12-hex line digests, not prose. Checked on SlydeCode: the rendered baseline fell from 38,485 to 19,387 characters. The lines only the dropped file had (here "No leas el AGENTS.md") are not shown to the model. The threshold also joins the baseline identity, so sessions resumed across this change may rebuild the baseline once.
