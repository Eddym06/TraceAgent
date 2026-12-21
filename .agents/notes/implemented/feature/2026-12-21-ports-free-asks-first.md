# Agent Note: `ports` asks before it stops a process

Status: implemented

## Problem

`PLAN.md` (Fase 4) recorded that `ports` with `action: "free"` stopped the process listening on a port with no approval of its own. The process can be a server the user started deliberately, another project's dev server, or a database, and stopping it cannot be undone by the workspace checkpoint store. Every other tool that acts outside the workspace in a way the user may not expect (`browser_upload`, `browser_eval`, form submission) already asks first.

## Decision

- `packages/fs/tool-extras/src/ports.ts` exports `reviewPortsCall(args)`. It returns `ask` with the reason `Stop the process listening on port <n>` (or `ports <a>, <b>`) for `action: "free"` with at least one numeric port, and `allow` for every other call. A `free` call that names no numeric port is left to the tool, which rejects it before stopping anything.
- `registerPortsTool` registers a `tools/pre-execute` listener that calls `next()` first and turns only an `allow` verdict for an agent's `ports` call into that `ask`, following the browser approval listener in `packages/browser/tool-browser/src/index.ts`. A `deny` or `ask` from an earlier gate is returned unchanged.
- Agent-less calls are not reviewed, as in `packages/interaction/permission-presets`: no session routes their question to a user, and the tool registry would turn the question into a denial.
- The tool description now says that `free` asks the user first.

## Alternatives considered

**Ask inside `execute` through `ctx.get('approval')`.** Rejected: the registry already owns the question, its audit, cancellation, and the mapping of each approval outcome to a denial reason; a second path would bypass permission presets and hooks.

**Skip the question in `danger-full-access` like the browser listener.** Rejected: permission presets already decide what each access level asks, and the `rules` scope of Full Access turns this question into `allow`. Reading the sandbox mode here would add a dependency on `sandbox-policy` for a decision another plugin owns.

## Consequences

In Sandbox access with `approval: ask`, the user approves or rejects each `free`; a rejection leaves the listener running and the model receives the rejection reason. Full Access allows the call without a question, and Semi Access does too, because `classifyApprovalRequest` rates `ports` as medium risk. Raising it to high risk would be a separate decision in `packages/interaction/user-approval`. Unit coverage: `packages/fs/tool-extras/tests/ports.spec.ts` (`ports approval`).
