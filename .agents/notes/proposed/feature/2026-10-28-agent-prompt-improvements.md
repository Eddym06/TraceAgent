# Agent Note: Improvements to the Agent-mode prompt

Status: proposed

## Problem

The Agent-mode persona (`packages/preset/agent-presets/presets/agent/agent.cordis.yml`, the `persona` entry) is mostly a list of cautions: do only what the task requires, prefer reversible steps, do not run destructive commands, stay inside the workspace, verify, ask with `ask_user_question`. It says little about how to work well, so the model gets no guidance on exploring a repository, on using TraceAgent's own tools, or on finishing a task without asking for permission at each step.

## Proposal

1. **State the work cycle.** Understand the request, explore before editing, plan, work in small steps, verify, summarize. One short paragraph, not a checklist the model recites.
2. **Teach exploration.** Use `glob`, `grep` and ranged `read` before opening whole files. Read neighbouring files to match their style. Never edit a file that was not read.
3. **Make autonomy concrete.** Keep going until the task is done. Ask with `ask_user_question` only when missing information would change the result. When a step fails, diagnose and retry before stopping.
4. **Tie the task list to the tool.** Create the list once for multi-step work with `todo_write`, then change it by id with `update`, `add` and `remove`; mark each task done as it finishes; skip the list for trivial tasks.
5. **Treat a goal as a contract.** With an active goal, do not call it done without checking it, and say what is left when something remains.
6. **Explain long commands.** A foreground command that runs past two minutes moves to the background as a job. Remember the job, read it with `job_output`, set an explicit `timeoutMs`, and do other work while it runs.
7. **Say when to delegate.** Subagents for independent or research work, with the full context they need; not for steps that depend on the previous result.
8. **List the product's tools in one line each.** Skills, MCP servers, `memory_remember`, `web_search` and `web_fetch`, the browser, `schedule_create`: when each applies.
9. **Describe how the app behaves.** The user sees the task list, the goal and the edited files, with Undo and Keep. The agent works on the user's real folder, so its changes are visible at once and can be undone. Do not invent paths other than the ones the tools report.
10. **Shorten the safety rules.** Keep them as a brief, concrete list and remove repetition.
11. **Close well.** Summarize what changed, what was verified and what could not be checked, in the user's language.
12. **Keep the formatting rule.** Mermaid and LaTeX only when they make the answer clearer.

## Risks

- A longer prompt costs tokens on every request. Keep it compact and measure the request size before and after.
- Instructions that name tools go stale when tools change. Derive tool lines from the tool sections already registered through `systemPrompt.section` where possible, and keep only the cross-tool guidance in the persona.
- Prompt changes alter model behaviour. Run a real multi-step session before and after, and compare the task list, the number of questions asked and the verification step.

## Acceptance criteria

## Alternatives considered

**Leave the persona as a list of cautions.** Rejected: it explains what not to do and never how to work, so the model explores, plans and finishes by improvisation.

**Move every rule into tool descriptions.** Rejected: cross-tool guidance (the work cycle, when to delegate, how to close) names several tools at once, and tool descriptions are owned by the packages that register them.
