# Agent Note: Moving long commands to the background, and the glyph's beam hand-over

Status: implemented

## Problem

1. A foreground `bash` or `pwsh` call blocks the model until the command ends. A build or test run of several minutes leaves the model idle, although it could work on something else.
2. The glyph's one-shot draw (`logo`) and its `loader` ended abruptly: the hero mark stopped after drawing and the thinking glyph switched to a static mark in one frame, sometimes with the rocket or stroke attributes left part-way from the last frame.

## Decision

**Move to the background.** `runDetachable` in `@eddym06/traceagent-shell` waits for a foreground run up to `moveToBackgroundMs` (default 120000, `0` disables) and returns either the result or the command still running. `tool-bash` and `tool-pwsh` hand a running command to `ctx.jobs` with its real start time (`JobStart.startedAt`), cancel through the job, and answer with the job id, start time and wait. The model's own `timeoutMs` keeps counting from the start; a command with no `timeoutMs` may run to the executor's cap while it waits, so it can outlive the wait; a command whose `timeoutMs` is not longer than the wait never moves. The move needs the job runtime and `enableRunInBackground`; when the registry refuses the job the call keeps waiting as before. A moved command has no incremental output, so the job is final-output-only: its output arrives when it ends.

**Timing the model can read.** Every job snapshot carries `runningMs`. While a job runs, `job_output` puts `[started <ISO time>, running for <duration>]` before the status line, and `job_list` shows the same clause, so a model coming back to a job can tell how long it has run. The Overview lists the moved command because it is an ordinary job.

**Glyph.** `TraceGlyph` takes `then="beam"`, `beamCycles` and `finishing`. A `logo` draws and then runs the beam; a `loader` told to finish never stops part-way: it finishes the mark and then runs the beam, for as many sweeps as `beamCycles` says (forever when absent). Told during a draw it finishes that draw; told while the finished mark is held it starts the beam at once; told while the mark is erasing or erased it draws the mark again at once, in 1.2 seconds, and then runs the beam. The first version waited for the cycle to end and then drew for 2.2 seconds, which left the mark almost empty for up to two seconds after the answer had arrived, in roughly half of the turns. Whenever an animation stops, the driver writes the finished frame, so no rocket or stroke attribute is left behind. The beam layer is rendered from the first frame whenever `then="beam"` is set, and its strokes paint the whole mark until they are clipped, so the driver clips them to nothing whenever there is no beam: before the first version did, the hero showed the finished mark, dim and without its rocket, from the first visible frame, and the draw ran on top of it instead of starting from an empty mark with only the head. The hero mark uses `then="beam"` with no limit; the thinking glyph finishes and runs two sweeps, and only when it was animating while the Turn ran, so history does not animate.

**UI colour.** On a dark surface the hero headline is plain white. The user's message bubble has no coloured edge; while the agent works its edge breathes in grey.

## Known gaps

- The move is not applied to `tool-bash-persistent` or `tool-pwsh-persistent`.
- The tool-bash tests do not run on Windows (no POSIX shell); the move tests there use a scripted executor and were run through a temporary copy of the package.
- The beam sweep count for the thinking glyph (two) is a default, not a setting.

## Consequences

A long foreground command no longer leaves the model idle: the call returns a job id the model reads later, and the job appears in the Overview like any other. Job snapshots and `job_output` state how long a job has run. The hero and thinking glyphs finish their draw and hand over to the beam instead of stopping mid-frame, and the Turn pill keeps the brand glyph in every state.

## Alternatives considered

**Start every foreground command as a background process and read its output.** Rejected: `ShellProcess` carries one merged output stream, so every foreground result would change shape for all commands to benefit the rare long one.

**Letting the tool call's cancellation stop a moved command.** Rejected: the call has ended by then; the job owns the command and `job_kill` or the owner's disposal stops it.

**The pill keeps the glyph in every state.** The Turn pill swapped the glyph for a plain sparkle while any tool in the Turn had failed or waited for approval, so a failed command made the brand mark vanish mid-turn. It now always renders the glyph (a loader while the Turn runs, finishing into the beam when it ends); the error and approval colour stays on the label.

**Live pill labels and failures.** While a Turn runs the pill shows a symbol for the action (terminal, writing, reading, searching, delegating and so on) before its label; a terminal command that runs a test suite reads `Running tests` / `Probando`, any other one `Terminal`. A failure no longer colours the pill red or opens the process: the label says `Failed` / `Fallido` for under three seconds and returns to the live action, and a failed group opens only when the process is already open.

**Context row.** The Overview's Context row is not a tab: it opens downward in the rail like Background Tasks, onto the context occupancy ring with its system prompt, tool definitions and messages split (moved out of the composer, package `ui-sidebar-context`) and the tokens the MCP servers' tool definitions cost. The `mcpManager` Remote gives each row a `toolTokens` estimate (characters divided by four). The Browser tab still opens from the guide page and from the first `browser_*` call. Checked in Edge against the running app: 7% of context used, the three composition rows, and one MCP server at about 8.1K tokens.

**Readable live pill.** Each action stays on the pill for at least 0.8 seconds, shown in order (up to three waiting; older ones are dropped so the pill never lags far behind), so quick reads and commands can be seen. Checked against the running app: `Reading package.json`, `Terminal node -v` and `Reading prueba2.txt` each stayed about a second.

**Overview rail.** The Overview is no longer a dropdown from a header button: it is a fixed column on the right of the conversation, always shown, listing Review, Files, Terminal, MCP & Skills, Context and the background tasks (seat `conversation.session.overview`, rows still contributed through the `sidebar.right.overview.*` seats). The conversation narrows by the rail's 224 px; below 1100 px the rail keeps only its icons. The header keeps the button that opens and closes the right panel. The pen-on-list symbol the old Overview button carried now marks the pill when it is writing or editing.

**Earlier history loads by itself.** The paging row above the transcript is watched with an `IntersectionObserver`: when it comes into view the next page loads, and again when a page leaves it still in view, so scrolling to the top keeps loading without pressing `Load earlier`. In the running app, scrolling a long session to its top grew the transcript from 59 to 1170 turns in eight steps. The button remains for a browser without the observer and as a retry.

**Editing or resending an in-place turn.** A turn that ran in place has no copy to branch from, but its file changes are journaled. Edit and Re-run on its message used to be disabled; now they first open the undo dialog over that turn and every later journaled turn, and branch the conversation from there once the files are restored. The server side of `fork` accepts `rewindTurn` for an in-place turn only when every journaled turn from it on is already undone (otherwise `session/fork-unavailable`), and creates no branch view because the child shares the folder. A turn the journal cannot restore stays unavailable. The dialog was seen in the running app on a real session (turn 12, two files, the not-covered note for `pwsh`); the file restore and the fork after it were not run there, to leave the files alone, so that path is covered by unit tests only. The unavailable texts now say what an in-place turn can still do.
