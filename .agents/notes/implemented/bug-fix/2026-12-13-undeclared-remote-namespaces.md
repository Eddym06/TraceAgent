# Agent Note: Client plugins read Remote namespaces they did not declare

Status: implemented

## Problem

Opening any file in the right Sidebar left the panel empty. The document preview read `ctx.remote.workspaceGit` without declaring it, and the gateway's namespace rejects such a read with `cannot get property "remote.workspaceGit" without inject`. The Trajectory view read `ctx.remote.session` without declaring `remote`, so loading a checkpoint diff failed the same way. The specs passed: one used a plain object as the Remote, the other provided it from the root context, where every plugin can read it without an injection.

## Decision

- The preview reads the optional Git namespace with `ctx.get('remote.workspaceGit')`.
- The Trajectory view declares `remote` and `remote.session`.
- The specs reproduce the app: the preview's Remote rejects the undeclared namespace, and the Trajectory's Remote is provided by another plugin.

## Alternatives considered

- **Declaring `remote.workspaceGit` in the preview.** Rejected: an assembly without the Git Remote would lose every file preview.

## Consequences

- A spec that provides a Remote from the root context still cannot detect a missing injection; no gate checks it.
