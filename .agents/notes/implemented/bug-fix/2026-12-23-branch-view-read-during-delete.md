# Agent Note: a branch view that is being deleted reads as absent

Status: implemented

## Problem

At startup the checkpoint policy deletes the branch views of sessions that no longer exist. The delete removes a directory tree, so for a moment the metadata file exists and the workspace does not. `BranchViewRegistry.get` then failed with `ENOENT`. The file panel and the session branch command call `get`, and the `node 24 / coverage` lane failed on it.

## Decision

The registry records the views it is deleting and answers `undefined` for them. A read that began before the delete returns `undefined` when its workspace is missing and the delete is running or the metadata is gone. A workspace that is missing without a delete still fails.

## Alternatives considered

**Delete the metadata first.** Rejected: a process that stops between the two deletes leaves a directory that no later scan can recognize as a view.

**Retry in the test.** Rejected: the test read the registry the way the file panel does.

## Consequences

The record is kept in the registry instance. Another process that reads during the delete can still see the failure; one TraceAgent process owns a views root at a time.
