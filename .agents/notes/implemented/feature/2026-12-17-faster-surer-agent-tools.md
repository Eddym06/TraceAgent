# Agent Note: Faster, surer agent tools

Status: implemented

## Problem

The agent spends most of its turns on mechanics rather than on the task. Two of the costliest patterns: it edits, carries on, and only learns at the end of the turn that the edit broke the build, so it has stacked more edits on a broken file; and it renames a symbol by editing each text match, which misses re-exports and shadowed names and rewrites strings and comments that merely share the name. Finding a declaration by name also costs a grep plus several reads, because a text search returns every mention rather than the declaration. And the agent re-reads files it already has in context, often several times in one turn, paying the full text each time.

## Decision

### Diagnostics right after each edit

`ta-edit-diagnostics` checks the files a watched call changed as soon as that call returns (`afterEachEdit`, on by default, bounded by `afterEditBudgetMs`), and appends a short user-role notice after the tool result only when the call introduced errors that were not in those files before it ran. The before-text is captured per call, through the same `fs/before-mutate` actor the end-of-turn check already uses, so a tool that writes files it was not named on (a directory given to `ast_replace`, a rename) is covered. The end-of-turn steer stays as the backstop for anything the per-call check could not finish. `ast_replace` and `lsp_rename` join the default watched tools.

### Rename and workspace symbols through the LSP seam

The `ctx.lsp` vocabulary grows from six operations to eight. `findWorkspaceSymbols` (`workspace/symbol`) carries a `query` and answers about the whole workspace; its file only selects the server. `rename` (`textDocument/rename`) carries a cursor and a `newName` and returns the per-document text edits; the seam itself still never writes, and a server-initiated `workspace/applyEdit` stays rejected. The stdio host advertises `documentChanges` without resource operations, prefers `documentChanges` over `changes`, merges edits to one document, and rejects as malformed any create, rename, or delete operation, because applying one would leave the transaction's file set.

`lsp` exposes `findWorkspaceSymbols` as a seventh read-only operation. A new `lsp_rename` tool applies a rename: it reads each target through `ctx.fs` (contained in the workspace, under `maxRenameFileBytes`, at most `maxRenameFiles` files), applies the edits in UTF-16 against the original text (keeping a byte-order mark and any line terminator), writes every file with `replaceIfVersion` inside one `executionSafety` transaction, runs `editValidation`, and rolls all files back on any failure. `preview` reports the files and edit counts without writing. The tool and its prompt sentence register only where `fs`, `executionSafety`, and `editValidation` exist, so a read-only deployment keeps the query tools alone and its prompt never names a tool it lacks.

### Unchanged reads and reads by symbol

`read` remembers, per session, which windows (path, offset, limit) the model was shown and at which file version. A repeated read of the same window at the same version returns a short `<unchanged>` note instead of the text; `fresh: true` skips the check, and `readCache: false` turns it off and drops the argument. A window is remembered only when its `tool/result` lands in the session log with exactly the text the read produced, so a result a spill or another plugin rewrote never counts as seen, and any surface replacement (compaction or a pruned tool result) forgets the whole session. Reads from inside `run_code` neither answer from nor feed the memory, since their text goes to a program, not to the model; a subagent has its own session and so its own memory.

`symbol` reads one declaration by name (`Outer.inner` for a nested one) through the optional `lsp` service's `getFileOutline`. Without a server, a session workspace, or a match, the call fails with a message that says so and, when nothing matched, lists the file's top-level symbols. When several declarations share the name, the first is returned and one line after the footer lists where the others start.

## Alternatives considered

**Leave the per-edit check to the end of the turn.** The end-of-turn steer already catches the same errors, but only after the agent has built on top of them; the per-call notice costs nothing on a clean edit and saves the rework on a dirty one.

**Let the server apply the rename through `workspace/applyEdit`.** That would write outside `ctx.fs`, so no containment, no version check, no transaction, and no validation rollback. Computing the edit in the seam and applying it in the tool keeps every write on the one audited path.

**A separate rename seam or a raw protocol escape hatch.** Both would bypass the closed operation union that keeps providers and the tool compile-checked together; two more union arms cost one switch case per consumer.

**Accept resource operations in a rename.** Moving a file when a class is renamed is sometimes what a server proposes, but the transaction targets are the files read up front; a create or delete would need a second, unvalidated path. The edit is refused instead, and the agent can move the file with the move tool.

**Share the unchanged memory with subagents.** A subagent never saw its parent's results, so answering it "unchanged" would hide text it does not have. The memory stays per session.

**Cache file contents instead of what the model saw.** That saves disk reads, which are cheap, but not tokens, which are what the agent pays for; a content cache would also have to be invalidated on every write by any route.

## Consequences

The agent learns about a broken edit one step later at most, and renames become one atomic call that the server resolves. Each watched call can now cost up to `afterEditBudgetMs` of extra wall time when a language server is slow; a check that runs out of budget reports what it found so far, and the end-of-turn check still runs. `lsp_rename` inherits the server's notion of the symbol: a server without `renameProvider` answers `LSP_UNSUPPORTED_OPERATION`, and a rename the server cannot see (a dynamic property access, a string key) is not made.

A repeated read now costs one short line, but only while the earlier result is still in context; after compaction the full text comes back once. A model that wants the text again for any reason can pass `fresh: true`. Reading by symbol depends on the language server's outline: a server that reports no symbols for a file, or none mounted, leaves `offset` and `limit` as the way in.
