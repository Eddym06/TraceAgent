# Agent Note: a probe snippet that outlives its call keeps running

Status: implemented

## Problem

`probe` stopped its process when a call reached its time limit, 30 seconds by default, so an analysis that ran a little long lost every loaded value and intermediate result.

## Decision

The time limit is how long one call waits. When it passes, the snippet keeps running in the same process and the result says so; `probe` with `wait: true` waits again and returns everything the snippet printed and its value. Other code is refused while one runs, `reset: true` stops it, and the idle limit closes a process nobody collects from. A cancelled call still closes the process. Compiled languages keep their hard limit because they run through the shell tool.

## Alternatives considered

**Raise the default limit.** Rejected: any fixed limit still destroys state when a computation passes it.

**Interrupt the snippet and keep the process.** Rejected: a Node or Windows Python process cannot be interrupted reliably mid-computation without losing state.

## Consequences

A runaway loop now consumes a core until the agent resets it or the idle limit, 15 minutes, closes it.
