# Agent Note: Agent evaluation bench

Status: implemented

## Problem

A change to the agent's prompt, tool guidance or loop was judged by reading one transcript. One run of a model is noisy, so a reading says little about whether the change helps, and nothing recorded what the agent did before the change. The recorded-session snapshots replay fixed model output and cannot measure a model's choices, and the real-API e2e tests check that one scenario works, not how the agent works across a set of tasks.

## Decision

`scripts/agent-evals.ts` runs the headless profile on fixture tasks under `.agents/evals/agent/tasks/<id>/`, judges every run with the task's own commands, and summarizes how the agent worked from its session log.

**Tasks.** A task is a `task.json` (prompt, `verify` commands, optional `answer.mustMatch` patterns and `unchanged` files), a `workspace/` the agent starts in, and a `solution/` holding the files a correct solution changes. The seven shipped tasks cover fixing failing tests, a cross-file rename plus a feature with a slow command, implementing from a written spec, debugging a crash from a stack trace, extracting duplicated code, a read-only question, and scope discipline (a similar-looking correct expression the agent must not touch). Fixtures store `README.md` and `package.json` with a `.fixture` suffix and the runner removes it on copy, so documentation and workspace gates never read a fixture as a repository document or package.

**Judging.** A run passes only when every `verify` command exits 0, the final answer matches every `answer.mustMatch` pattern, and every `unchanged` file is byte-identical to the fixture. A run whose CLI exited non-zero without a timeout and wrote no session log is an infrastructure error, reported separately and left out of every rate, because it says nothing about the agent.

**Measuring.** The runner decodes the session log (concatenated zstd frames) and reports steps, tool calls by name, the largest number of calls in one assistant message, whether `todo_write` was used, how many calls were targeted edits, how many `write` calls overwrote a file the run had read, whether a check-like shell command ran after the last change, finish-gate reminders, tokens and wall-clock seconds. Rates over changes are computed only for runs that changed files.

**Using it.** `--selfcheck` proves each fixture fails before the agent runs and passes with its reference solution; the spec runs it in CI without a key. `--label name --repeat n [--persona-file f] [--patch overlay.yml]` runs a variant and writes a JSON file under `.artifacts/agent-evals/`; `--compare a.json b.json` prints the variants side by side. `--persona-file` renders a persona as a `system-prompt` overlay, so a candidate prompt is tested without editing a preset.

## Alternatives considered

**Put the bench under `benchmarks/`.** Rejected: that tree owns deterministic performance gates and forbids network services, and this bench calls a real model.

**Score runs with a model judge.** Rejected: an objective exit code from a command the task owns is cheaper, stable and cannot flatter the agent. Free-text quality is only checked where a task has a factual answer.

**A recorded-session snapshot per prompt change.** Kept for what it does, replaying a fixed transcript, but it cannot show that a different prompt changes the model's choices.

## Consequences

A prompt or loop change can be compared with a baseline over the same tasks before it ships. The bench costs real inference and takes minutes per variant, so it is a local tool, not a CI gate, and a handful of repetitions shows a direction, not statistical significance. The headless profile mounts neither the agent presets nor their tools beyond the base set, so a persona is compared with another persona on the same tools; behavior that depends on tools the headless profile lacks (browser, `ask_user_question`, memory) is not measured. The session-log reader depends on the zstd frame layout and the `session.v*.jsonl.zstd` file name, and fails on a format it does not know instead of guessing.
