# Agent Note: Desktop startup timing log

Status: implemented

## Problem

Desktop launches on Windows take about 7 seconds in some runs and about 33 seconds in others. A slow launch leaves no record, and tracing a second launch does not reproduce it.

## Decision

Every launch appends JSON lines to `<Harness home>/desktop/startup.jsonl`. Electron records its stages; the Desktop Host records its stages, each plugin state change during boot, and a one-second heartbeat with CPU time and active Node resources. The log is always on, rotates to `startup.jsonl.1` above 2 MiB, and a write failure never fails a launch.

## Consequences

Every launch writes several hundred short records through one open descriptor. The log contains plugin names and timings, no session content.

## Alternatives considered

An opt-in environment variable was rejected: the slow launch is intermittent, so the record must already exist when it happens. Sending Host records to Electron over IPC was rejected because it would change the Host protocol and lose the records of a Host that hangs.
