# Agent Note: faithful Turn trace and the feedback the agent reads

Status: implemented

## Problem

The agent and the reader were both shown something other than what happened. `run_tests` returned `|-` for a multi-line `node:test` assertion, and a PowerShell error quoted the encoding statements the executor prepends. The `read`, `write`, and `edit` descriptions did not state their limits or preconditions. In the compact transcript a Turn's last activity pill sat below the closing reply, a Turn with only injected context read "Thought for a while", one modified file appeared in three places with two Undo buttons, a finished plan stayed above the composer, and tooltips inside a `backdrop-filter` surface were positioned off screen.

## Decision

`parseTap` reads YAML block messages. The PowerShell preamble ends with a newline, so errors quote only the caller's command. The three file-tool descriptions state what the call returns, its limits, and what must be true before it.

Each ended Turn has one header at its top, the TraceAgent glyph and the date, which unfolds every step downward. Segment pills stay after their own steps. An in-history system prompt update is not drawn in the transcript; it stays in the session log and the trajectory view. No pill is drawn below the closing words of a completed Turn, or for a segment with neither a counted action nor reasoning text.

The edited-files bar is the one place that lists modified files and offers Undo; editing or re-running a user message keeps its own restore offer. The per-Turn "Undo changes" button and the "Files changed" row are removed, and a declared file the Turn only modified gets no card. When the latest Turn ran in the workspace without an isolated copy, the bar's Undo has no checkpoint to copy from and restores through the change journal instead. A plan with every task completed leaves the dock. Tooltips are portaled to `body`.

## Alternatives considered

Loading rarely used tools on demand was rejected: the tool list is part of the cached request prefix, so changing it mid-session discards reuse, while the whole list is a small share of the model's context window. Superseded by [deferred tool loading](../../proposed/architecture/2026-12-19-deferred-tool-loading.md): the core tools keep a fixed order and a tool switched on with `enable_tools` is appended after them, so the cached prefix is never reordered, and the CLI and Web defer the rarely used tools from the first turn.

Removing `sandbox_permissions` and `justification` from the schemas under `danger-full-access` was rejected for the same reason: a mode switch would change the tool list.

Running the PowerShell command through a script block, which would keep line numbers exact, was rejected because it changes how `-Command` derives the exit code.

## Consequences

PowerShell reports line numbers one higher than in the command. Undo for an earlier Turn's files is reachable only by editing or re-running that Turn's message, and files changed by terminal commands are not listed by the edited-files bar. A delivered file that the Turn only modified is reachable from the edited-files bar and from file mentions in the reply, not from a card.
