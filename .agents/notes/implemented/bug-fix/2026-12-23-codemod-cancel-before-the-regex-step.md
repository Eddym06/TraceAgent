# Agent Note: cancelling a codemod before its regex step stops it

Status: implemented

## Problem

`codemod` runs each regex step in a worker thread and stops the worker when the call is cancelled. The step only listened for a new abort event. A cancel that landed earlier, while the tool still listed and read files, fired no further event, so a regex that backtracks without end ran until its time limit. The unit case that cancels after 300 ms failed this way on a slow CI runner.

## Decision

`runRegexStep` rejects at once when its signal is already aborted, before it starts a worker.

In the same CI run a gate-runner case failed because its child process printed `ready` before it installed the signal handler that the test then relied on. The child now installs the handler first.

## Alternatives considered

**Check the signal only in the tool.** Rejected: the tool already checks after its directory search, and each step needs the check because a call can hold several.

## Consequences

A direct test starts a step with an aborted signal; before the change it waited for the full time limit.
