# Agent Note: the reminder marker shows before any conversation is opened

Status: implemented

## Problem

The sidebar alarm icon reads the `schedule` projection from the Session list. The shipped modes mount the Schedule package per preset, so the projection was registered only after some Session had mounted a preset. After a restart, Sessions with pending reminders showed no icon.

## Decision

`@eddym06/traceagent-schedule/service` registers only the projection, and the Web bundle mounts it. The registry counts registrants per key, so the preset mounts keep working beside it.

## Alternatives considered

**Mount the whole Schedule package at Host level.** Rejected: its tools and timers belong to the preset that offers them.

**Import the definition from `ui-schedule`.** Rejected: the dependency policy classifies runtime imports between packages and forbids adding an exception without review.

## Consequences

The Web bundle always has the projection; reminder tools and timers stay with the preset.
