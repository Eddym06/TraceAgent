# Agent Note: Close the evolution plan by shipping, declining, or deferring each item

Status: implemented

## Problem

`PLAN.md` carried fourteen open items across five phases. Four of them were already delivered by packages this fork added, two were answered by machinery that already existed under a different name, and eight described capabilities that no package provides. The plan listed them alike, so a reader could not tell a shipped capability from an unstarted one, and a later contributor would have paid to rebuild something already mounted in the shipped composition.

## Decision

Every open item is now marked in `PLAN.md` as delivered, closed without implementing, or deferred with its reason and what would unblock it. No capability was implemented by this change.

### Delivered by packages already in the tree

These four items described work that already existed under another name; `PLAN.md` now points at the owning package instead of restating the goal.

| Plan item | Owning package | What it already does |
|---|---|---|
| Token-aware pruner keeping large output out of context | `dsh-spill-local` + `dsh-spill-policy` | Above `maxInlineBytes`, a plain-text tool result becomes a bounded head/tail preview with a locator; the full text stays retrievable through the spill backend. Both rows are mounted in `packages/bundle/base`. |
| Validate every multi-file refactor with diagnostics inside a transaction | `dsh-edit-validation` + `dsh-execution-safety` | `verify()` runs the deployment's configured checks while the transaction is still open and restores every written file when a check fails. `write`, `edit`, `multi_file_edit`, and `ast_replace` share that path. |
| Atomic AST multi-file replace | `dsh-tool-ast-grep` | `ast_replace` plans node rewrites by byte range, refuses overlaps and over-limit plans, and publishes through the `executionSafety` transaction. |
| Previews with a file count and rollback | `dsh-tool-multi-file-edit`, `dsh-tool-ast-grep` | Both tools take `preview`, validate the complete operation inside a transaction, roll it back, and report the affected files with their counts. |

A summary of the changed files, which the plan listed alongside previews, is not delivered: the plan never fixed what the summary should contain or how it should be bounded, so writing one would have guessed at a contract.

### Closed without implementing

**The Tree-sitter outline map with a per-file-version cache.** `lsp.getFileOutline` already answers what structure a document has, through the same seam the `lsp` tool uses, and `impact` composes that operation with `findReferences`. A second map would answer the same question behind a different interface, need one grammar per language, and still not cover a language the configured server resolves but no bundled grammar knows. The cache the plan asked for exists in a different and better place: the LSP pool keeps servers alive per workspace, so repeated outlines do not restart anything.

**Extending `impact` with the module graph.** The reference walk already reports imports and type-only usages, which is precisely what a call-hierarchy graph omits — that was the reason `impact` composes two existing operations instead of adding a third. There is also no runtime module graph to consult: `docs/module-graph.md` is a generated documentation artifact produced by `scripts/gen-doc-graphs.ts`, not a service a tool could query.

**Consolidating terminal, job, PTY, output, and trace data into structured results.** The seams already return structured values — `SubprocessOutcome` for a run, `SubprocessTerminalForeground` for foreground inspection, durable job records for `tool-jobs`. No concrete defect was demonstrated that this consolidation would fix, and inventing one would have replaced working structured results with a second shape.

### Deferred, with what would unblock each

| Item | Why it is deferred |
|---|---|
| MarkItDown for compatible documents | It puts a Python dependency on a tool call's path. The fork ships a Python code-runtime backend but no document-conversion service, and the packaging, the size bound, and the behavior when the interpreter is absent are unresolved. |
| SQLite, WASM, PDF, and generic binary inspectors | `read_image` covers images through the attachment store. The other formats each need their own parser and a bounded result contract that does not exist. |
| Execution tracer for Node/V8, Python, and native processes | Each runtime needs its own debugger integration with its own protocol and lifecycle. |
| Port-conflict resolution with PID identification and approval | No host port-inspection facility exists (`EADDRINUSE` handling is absent from every package source), so the base the approval flow would sit on has to be designed first. |
| Model-visible interactive-command interceptor | The detection half exists: `inspectForeground()` and `inputWaiting` on the subprocess terminal handle, consumed by `terminal-bash`. The missing half is the policy. A model-facing tool must be registered in three composition sites and reflected in the generated catalogs and session sidecars, so it belongs in its own change. |
| Configurable truncation for output the subprocess seam no longer collects | `spill-policy` bounds a tool's result, not a stream the tool never retained. |
| LSP-based multi-file replace | The LSP seam is read-only by design. Publishing a `WorkspaceEdit` needs a new operation family with its own preview and rollback. |
| Persistent Git checkpoints | `executionSafety` offers observational checkpoints in memory. Persisting them means deciding their format, their retention, and what happens when the user already has their own uncommitted changes. |
| Benchmarks for context cost, latency, recovery, and rollback rate | The existing harnesses measure session mechanics. Measuring these four properties of the new capabilities needs a dedicated harness with a stable measurement. |

## Alternatives considered

**Implement the eight deferred items now.** Rejected because none of them has an evidence-backed contract. Each one either adds a runtime dependency, needs a base facility that does not exist, or changes a model-visible surface that requires the composition sites, catalogs, and session sidecars to move together. Building them on a guess would have produced a contract the next change would rewrite.

**Leave `PLAN.md` unchanged and record only the closures.** Rejected because the four delivered items were the ones most likely to be rebuilt. A reader who sees "add a token-aware pruner" beside "add a MarkItDown integration" cannot tell that the first is already mounted in the shipped bundle.

**Close the deferred items as unnecessary too.** Rejected because they describe real capability gaps — there is no port-conflict resolution, no format inspector beyond images, and no model-visible interactive-command policy. Marking them unnecessary would have asserted a decision the evidence does not support.

**Extend an existing package instead of writing a closure note.** Rejected because these decisions belong to no single package: they span four delivered packages, two closed items, and eight deferrals, and `PLAN.md` is the artifact whose state was wrong.

## Consequences

`PLAN.md` is now the authority for what remains, with each item naming either the package that already does it or the missing piece that blocks it. A contributor reading it cannot mistake a shipped capability for an open task.

The closure asserts that four items were already delivered. That assertion is checkable and was checked: the spill rows are mounted in `packages/bundle/base/cordis.patch.yml`, `edit-validation` and `execution-safety` are mounted there too and call `verify()` from the four mutating tools, and both preview paths return a file count while leaving the tree unchanged. The two closed items rest on the `impact` design and on `docs/module-graph.md` being generated documentation rather than a service.

Nothing in this change alters runtime behavior, so no snapshot, catalog, or wire format moves. The six Agent Note–era statements in `PLAN.md` are unchanged in substance; only the pending items gained a status and a reason.

The deferred list is a debt with named blockers, not a backlog with owners. Each item becomes actionable when its blocker is chosen — a document-conversion dependency, a port-inspection facility, a language-server write operation — and that choice is the decision each item is waiting for.

## Testing

`pnpm run test:docs` covers the `PLAN.md` wording through the documentation gates, and `pnpm run typecheck` was unaffected because this change adds no TypeScript. The delivery claims above were verified against the tree: `packages/bundle/base/cordis.patch.yml` mounts `spill-local`, `spill-policy`, `execution-safety`, and `edit-validation`; `packages/fs/tool-ast-grep/src/index.ts` and `packages/fs/tool-multi-file-edit/src/index.ts` call `ctx.editValidation.verify()` inside their transactions; and `packages/fs/tool-fs/src/mutation.ts` reads the same service through `ctx.get()` for `write` and `edit`.
