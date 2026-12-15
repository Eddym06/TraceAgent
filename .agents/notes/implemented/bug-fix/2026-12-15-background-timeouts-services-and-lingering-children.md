# Agent Note: a command's time limit is the model's, background commands have one, and servers have none

Status: implemented

## Problem

A foreground command moved to the background was stopped after the executor cap of ten minutes, and the model was told only that its timeout "still counts". A command started with `run_in_background` had no limit at all, so a forgotten process ran until the session ended. A server had no way to say it must stay up, and it was sent review reminders at 2, 10, 30 and 60 minutes. When a command exited but a child process kept the output open, the call returned after the three-second pipe drain with a clean result: the child's later output was lost and the model was not told. The job guidance told the model to collect every job before a final answer, which pushed it to block on `wait: true` instead of ending its turn and being woken by the completion notice.

## Decision

The model sets its own `timeoutMs`; the executor's `maxTimeoutMs` is raised to a day in the base bundle and only bounds that value. A command that sets none gets `safetyTimeoutMs` (default ten minutes) when it runs in the background, from the start or after moving there, and the moved notice names the limit. A background command is stopped by `killAfter` in the tool and its job ends as `killed` with `timed out after <ms>ms`. `service: true` starts a background command with no timeout; the job is registered as a service, listed as `[bash, service]`, and skipped by the review schedule. The subprocess outcome carries `outputHeldOpen: true` when the pipe drain timer settled the command, and the shell tools render a marker before the exit marker that says to start the long-running program itself with `run_in_background`. The `pwsh` description tells the model not to wrap its command in a nested `powershell -Command`. The job guidance now says to end the turn with a note when nothing else is left to do, to use `wait: true` only for a job expected to end within about a minute, and that a service is never reminded.

## Alternatives considered

Leaving background commands without a limit was rejected because nothing then bounds a forgotten process. Killing surviving children when the command exits was rejected: a program that deliberately leaves a helper running would lose it, and a Windows Job termination there was not verified. Capturing the child's later output was rejected because the collectors stop at the drain boundary by design.

## Consequences

A background command that runs longer than ten minutes without its own `timeoutMs` is killed, so the model must set one or use `service: true`; the descriptions say so. A snapshot of any session that lists `bash` or `pwsh` changes with the descriptions, the new `service` parameter, and the job guidance. The `tool-bash` tests do not run on Windows, so the bash additions were written to mirror the pwsh ones and are checked by CI.
