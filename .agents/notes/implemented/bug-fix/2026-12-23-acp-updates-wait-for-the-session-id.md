# Agent Note: ACP configuration updates wait until the client has the session id

Status: implemented

## Problem

An ACP client could receive `session/update` with a `config_option_update` for a session it did not know yet. The bridge publishes a session to its own map before it answers `session/new`, and a model provider that registered in that gap triggered the update at once. Seven ACP snapshot scenarios failed on a developer machine for this reason, a different set each run, while CI passed them. The progress notes of two branches recorded the extra line as local noise.

## Decision

`AcpSession.announce` reads the option state for the `session/new` and `session/resume` responses. A topology change before that response advances a revision, and `announce` reads the state again, so the response carries the change. Updates flow once the state is read. `session/new` flushes the log before it reads the options, which leaves nothing slow between the read and the answer.

## Alternatives considered

**Filter the line out of the snapshots.** Rejected: the snapshots were right, and a client has no session to attach the update to.

**Publish the session to the map after the answer.** Rejected: the map also routes permission requests and durable events, and close uses it to clean up.

## Consequences

A provider that registers during `session/new` appears in its answer. The first `config_option_update` a client sees always names a session it already has.
