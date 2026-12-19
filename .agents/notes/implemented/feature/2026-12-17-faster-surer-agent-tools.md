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

### One edit call for many changes: `patch`

A new `patch` tool in `tool-multi-file-edit` takes up to 100 operations, works them all out in memory in order, and writes nothing unless every one succeeds. `replace` matches exactly, then whole lines ignoring trailing whitespace, then ignoring indentation (re-indenting the new text); an ambiguous match is an error unless `replace_all` is set, and a miss points at the line where the first line of `old_string` appears. `replace_symbol` and `insert` locate a declaration through the `lsp` outline, with the outline helpers now shared from `@eddym06/traceagent-lsp` (`findDocumentSymbols`, `symbolLineSpan`) so `read` by symbol and `patch` agree on what a name means; comments and decorators right above a declaration move with it. `create` and `delete` add or remove files, and `diff` accepts a unified diff or a `*** Begin Patch` envelope, placing hunks by anchor and context so stale line numbers still apply; renames are rejected. Every changed file is parsed with `syntaxIssues` from `edit-diagnostics`, and a change that adds parse errors is refused unless `allow_syntax_errors` is set. Warnings come from the `fs/write-intent` observation policy (not read, or changed since read) and from loose matches; they are reported, not enforced. Writes go through one `executionSafety` transaction with `editValidation`, `preview` rolls the transaction back, and the result is a diff cut at `patchDiffLines`. The diff comes from `@eddym06/traceagent-util-unified-patch` (from #30), the same zero-dependency writer `workspace-git` and the `multi_file_edit` and `ast_replace` previews use, so every edit tool prints one diff format with paths from the workspace root and `/dev/null` for created and removed files. The guards that track edits (`edit-diagnostics`, `verify-before-finish`, the stepwise permission preset, the checkpoint catalog) now know `patch`; the checkpoint catalog also gains `lsp_rename`, which was missing.

The five earlier edit tools (`edit`, `replace_lines`, `write`, `str_replace_editor`, `multi_file_edit`) stay registered with unchanged schemas. Their tests, snapshots, presets, and deployments name them, and a model already fluent in `edit` loses nothing; the prompt steers multi-spot and declaration-level changes to `patch`.

### Several commands in one call: `run_chain`

A new package `tool-run-chain` registers `run_chain`: up to `maxSteps` shell commands per call, each with a rule (`success` by default, `failure`, or `always`), with `parallel: true` joining a step to the one before it. Every step is a nested `ctx.tools.execute` of the `bash` tool (`pwsh` where bash is not registered) with the chain call as parent and root, so the sandbox, approvals, hooks, checkpoints, and `verify-before-finish` see each step exactly as a direct shell call. The answer is one summary line, one line per step, and the output of failed steps trimmed to head, tail, and error-looking lines. Three recipes build the steps: `git_status` reads porcelain v2 into a short report, `commit` stages and commits with shell-quoted arguments and reports the hash and files, and `verify` works out the project's own checks from package.json, pyproject.toml, Cargo.toml, and go.mod at the workspace root (the session's branch view when it has one). `permission-presets` asks once per chain: `run_chain` is stepwise-gated, its confirm rules read every step's command, and the nested shell calls of a chain it let through skip the second ask.

### Main content and a session cache for `web_fetch`

`web_fetch` now returns an HTML page's main content by default: the `main` landmark (or `role="main"`), else the page's only `article`, with navigation, buttons, icons, dialogs, and the page-level header, footer, and sidebar dropped. A `header`, `footer`, or `aside` inside an article or section stays. `full: true` returns the whole page as before, and the header line says when extraction applied. A bounded least-recently-used map, keyed by session id and requested URL, keeps successful (2xx) results for `fetchCacheTtlMs` (five minutes, `0` turns it off), so a repeat fetch costs no network round trip; the header gives the answer's age, and `refresh: true` fetches again. Rendering stays per call, so a cached page can be read in either mode.

### File texts shared with subagents

`read` keeps whole-file texts for a session tree (a root session and every subagent below it, found through `header.parentSession`), keyed by file target and version and bounded by `readSharedCacheBytes` (32 MiB, least recently used first; one file takes at most a quarter). A subagent that reads a file its parent or a sibling already read at the same version takes the text from memory, after its own stat and access checks. The unchanged-window note stays per session. Streamed files (large or of unknown size) are never kept.

### A workspace map in one call: `scout`

A new package `tool-scout` registers `scout`, which walks the workspace (or one folder in it) through `ctx.fs`, breadth first, within `walkDepth` and `maxEntries`, and passes over dependency, build, cache, and hidden folders (`.github` excepted). It reads only manifests (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, plus `pnpm-workspace.yaml`, `Makefile`, and `platformio.ini` at the root), never source files, and returns one map: languages by file count, root manifests with their scripts, packages, entry points, docs, CI files, and a folder tree with file counts. The answer is kept per session, folder, and tree depth until `refresh: true` or the session ends, and a repeat says it was kept.

### The installed API in one call: `api_lookup`

A new package `tool-api-lookup` registers `api_lookup`, which finds a package the way the runtime would, in `node_modules` from the given folder up to the workspace root or in a configured Python virtual environment, and returns its version and the signatures it exports. Node signatures come from the package's own declarations (the `exports` map's `types` conditions and subpaths, then `types`, then a `.d.ts` beside `main`), then from `@types/<name>`, then from the names its JavaScript entry exports; re-exports, bare `export { … }` of imported names, and the members of an `export =` namespace are followed within `maxFiles`. Python names come from `__all__` or the public `def`, `class`, and assignments of the package's modules. With `symbol` the tool returns one export's whole declaration with its doc comment.

### A stack trace mapped in one call: `trace_resolve`

A failing test or a crash report names files the agent should not edit: `dist/`, `assets/index-abc.js`, or a CI runner's `/home/runner/work/...` checkout. Without help the agent opens the built file, finds a minified line, then searches for the source by hand. `trace_resolve` takes the trace as printed, finds each file in the workspace (trying shorter tails of a foreign path), follows its source map to the original file and line, and shows the code around it. Library and runtime frames are counted and hidden, so the agent's first read is the first frame in its own code. Maps are decoded by a small reader in the package (VLQ, index maps, inline `data:` maps), so the tool adds no dependency.

### A data file described, not read: `data_peek`

A 40 MB API dump, a CSV export, or a local SQLite database is too big to `read`, and its first lines rarely show the whole structure: a key that only some records have, a column that is sometimes empty. `data_peek` merges every value into one shape per place in the data and returns that shape, with how often each key appears and a few sample rows; for CSV it types each column, and for SQLite it lists the tables with their row counts. JSON Lines and CSV are streamed and SQLite is read page by page by a small reader of the file format in the package, so the size of the file does not matter and every file system backend works.

### The breaking commit found in one call: `bisect`

A regression that worked in the last release is found faster by `git bisect` than by reading diffs, but done by hand through `bash` it moves the user's branch, leaves the tree detached if the turn ends early, and costs a tool call per commit. `bisect` takes a command that fails on the bug, a good commit, and optionally a bad one and a setup command, checks that the command passes at the good end and fails at the bad one, and runs `git bisect run` in a detached worktree of its own under the repository's git directory. It returns the first bad commit with its message, author, files, diff, and the command's output, and removes the worktree. The script runs as one nested call of the shell tool, like a `run_chain` step, and the permission presets ask once for the call, reading the command and the setup for the confirm rules.

### Failed CI read in one call: `ci_doctor`

A failed GitHub Actions run is thousands of log lines of setup, timestamps, and colour codes, and the agent cannot tell from them whether its branch caused an error or the default branch already had it. `ci_doctor` finds the newest commit's failed runs of a branch, pull request, or run with the GitHub CLI, keeps only the failed jobs' logs, and lists each error with its test, file, and line. Each error is compared with the same workflow's latest run on the default branch, or with its failures on other branches, and marked new, already failing there, also failing elsewhere, or likely flaky. The `gh` commands run as nested calls of the shell tool, so the sandbox and the approvals apply, and the permission presets ask once for the call.

### Code tried in a live process: `probe`

To answer one question about a library, a parser, or a data file, the agent wrote a scratch file, ran it with the shell, read the result, and started over for the next question, loading the same data again. `probe` keeps one Node process (which also runs TypeScript, with Node's own type stripping) and one Python process per session, so declarations, imports, and loaded data stay between calls, and each call shows its output and the value of its last expression. The processes are started through `ctx.subprocess` and confined by the sandbox provider under the session's access mode, and they close when the session ends, after a quiet spell, on a timeout, on `reset`, or when the access mode changes. C, C++, Go, Rust, and Java snippets keep no state: they are built in a temporary folder and run once as a nested call of the shell tool. The permission presets treat a `probe` call like a shell command and ask once for it.

### Slow code measured, not guessed: `perf_profile`

Asked to make code faster, the agent guessed at the slow function or added timing prints, ran, read them, and removed them again. `perf_profile` runs the command as written in one nested call of the shell tool, with `NODE_OPTIONS=--cpu-prof` or a `cProfile` start-up file on `PYTHONPATH`, so every Node or Python process the command starts writes a profile into a temporary folder. The same shell call sums those profiles into the top functions by self or total time, with file, line, and for Python the call count, and removes the folder; the agent reads one short table instead of a profile file it cannot read. The permission presets treat a `perf_profile` call like a shell command and ask once for it.

### One change across many files, previewed first: `codemod`

`codemod` runs a list of ast-grep and regex steps in order over the files under some paths and only previews unless the call passes back the preview id of an earlier call with the same arguments. The id is a hash of the steps, the paths, the globs, and every changed file's bytes before and after, so the files written are exactly the files the agent read in the diff; any change since gives a new preview instead. The writes go through the execution-safety transaction, and regex steps run in a worker thread with a time limit.

### Upgrade fallout found in one call: `migrate_check`

`migrate_check` takes a dependency and the version the project used before, reads the changelog that ships with the installed copy (a `CHANGELOG`-style file in the package folder, or a Python distribution's `.dist-info` folder, module folder, or `METADATA`), and keeps the notes of the versions after the old one up to the installed one. Notes whose wording says something breaks, is removed, renamed, or deprecated, or that sit under such a heading, are listed first, and the names they mention in backticks or as `name()` are searched for as whole identifiers in the workspace code files that import the package. The package is found with `api_lookup`'s own lookup, so both tools read the same copy.

### Only the tests a change reaches: `test_impact`

After a change the agent ran the whole test suite, slow in a large project, or guessed which test file covered the code it touched and missed the ones that reach it through another module. `test_impact` asks git for the changed files, uncommitted or since a base branch, in one nested shell call, reads the code files, follows the imports of every test file back to the changes (relative imports, the workspace's own packages through their manifests, and Python modules), and runs only the test files that reach a change with the project's own runner. Each test file is listed with the shortest import chain to a change, and a changed manifest, lockfile, or test configuration is named as one any test can depend on. The permission presets treat a `test_impact` call like a shell command and ask once for it.

### Failed visual snapshots reviewed before they are updated: `snapshot_review`

`snapshot_review` finds each `-actual` (or `-received`) image beside its `-expected`, `-reference`, or `-baseline` image, compares them pixel by pixel within a color threshold, and groups the changed pixels into regions with their size, place, and colors before and after. Snapshots whose names match `expected` are the changes the agent meant to make; any other real change is listed as odd, and snapshots whose regions are all a few pixels are listed as noise, so the agent looks at the odd ones before it runs the update command.

### The machine checked in one call: `env_doctor`

`env_doctor` runs one script through the session's `pwsh` tool (or `bash` when there is no `pwsh`) that only reads: the operating system and shell, each PATH entry and whether its folder exists, every copy of the common tools on PATH with the first one's version, the shells, PowerShell's execution policy, git's line ending and long path settings with the files whose line endings are committed as CRLF, mixed, or checked out against `.gitattributes`, the Windows `LongPathsEnabled` value, and the longest tracked path. It names the Windows failures that cost agents the most turns: the Microsoft Store `python` alias, a Restricted execution policy that stops `npm.ps1`, quoted or empty PATH entries, and paths past 260 characters with long paths off.

## Alternatives considered

**Leave the per-edit check to the end of the turn.** The end-of-turn steer already catches the same errors, but only after the agent has built on top of them; the per-call notice costs nothing on a clean edit and saves the rework on a dirty one.

**Let the server apply the rename through `workspace/applyEdit`.** That would write outside `ctx.fs`, so no containment, no version check, no transaction, and no validation rollback. Computing the edit in the seam and applying it in the tool keeps every write on the one audited path.

**A separate rename seam or a raw protocol escape hatch.** Both would bypass the closed operation union that keeps providers and the tool compile-checked together; two more union arms cost one switch case per consumer.

**Accept resource operations in a rename.** Moving a file when a class is renamed is sometimes what a server proposes, but the transaction targets are the files read up front; a create or delete would need a second, unvalidated path. The edit is refused instead, and the agent can move the file with the move tool.

**Share the unchanged memory with subagents.** A subagent never saw its parent's results, so answering it "unchanged" would hide text it does not have. The memory stays per session, and subagents share only the file texts, which change how often the backend is read and not what the model sees.

**Cache file contents instead of what the model saw.** That saves disk reads, which are cheap, but not tokens, which are what the agent pays for; a content cache would also have to be invalidated on every write by any route.

**Turn the old edit tools into aliases of `patch`, or retire them.** Aliases would change every old schema the model and the snapshots know for no token gain, and retiring them would break deployments that name them in `tools:` lists. Keeping them costs a few schema tokens per request.

**Apply `patch` hunks by line number only.** That is what `git apply` does, and it fails as soon as an earlier hunk or edit moved the text. Anchoring by context with the header line as a hint keeps model-written diffs usable.

**Run a chain as one shell script.** Joining the steps with `&&` in one `bash` call needs no new tool, but loses per-step rules, parallel groups, and per-step output, and the confirm rules would see one opaque string. A second shell runner inside the tool would bypass the sandbox and approval path, so each step stays a nested call of the existing shell tool.

**A readability scorer for main content.** Scoring blocks by text density (as Readability does) finds content on pages without landmarks, but its guesses are hard to predict and to test; landmarks are what modern pages mark, and `full: true` covers the rest.

**One cache for all sessions.** A shared cache would answer more calls, but a page may be tailored to the session that fetched it, and one session's answer would reach another; keying by session keeps them apart, and calls without a session are never cached.

**Build the map from `glob` results.** A glob over the whole tree returns every path and leaves the summary to the model, which is the token cost `scout` exists to avoid; a walk that counts and names only what matters gives the same orientation in a few dozen lines.

**Look the API up on the web.** A registry page or online documentation describes the latest release, not the copy the workspace installed, and costs a network call; the files in `node_modules` and the virtual environment are the version the code will run against.

- **A source map library for `trace_resolve`.** Rejected: only one position per frame is mapped, which the package's own decoder does in a few dozen lines, and a dependency would ship with every bundle.
- **`node:sqlite` or a SQLite package for `data_peek`.** Rejected: both need a path on the local disk, which a remote or sandboxed file system does not have, and the schema, the counts, and the first rows need only a few hundred lines of the file format.

- **`bisect` in the user's own checkout.** Rejected: `git bisect` moves `HEAD` and rewrites the working tree, so an interrupted run or a dirty tree costs the user their state; a detached worktree has its own `HEAD` and its own bisect refs.

- **`ci_doctor` reading the GitHub API directly.** Rejected: the `gh` command already holds the user's sign-in and works with GitHub Enterprise hosts, and running it through the shell tool keeps the sandbox and the approvals; a second token and HTTP client would bypass both.

- **`probe` through the shell tool for every language.** Rejected for Node and Python: a shell call starts a fresh process, so the state that makes repeated questions cheap would be lost; the live processes use the same sandbox provider and access mode instead, and close when the mode changes.
- **A debugger or notebook protocol for `probe`.** Rejected: a Jupyter kernel or the inspector protocol needs extra installs and much more code; a small driver that reads one request per line and answers with a marked line keeps output, errors, and the value apart with nothing but the interpreter.

- **Returning the profile files for the agent to read.** Rejected: a `.cpuprofile` is a large JSON graph and a `.prof` is binary, and summing them inside the shell call costs nothing but the runtime the command already uses.

- **Repeating `ast_replace` per pattern, or a `preview: true` flag as in `multi_file_edit`.** Rejected: both let the agent write a change it has not seen in full, and repeated calls leave a half-done change behind when one of them fails.

- **Fetching release notes from the registry or GitHub.** Rejected: the notes would describe releases other than the one installed, cost network calls and a sign-in for private repositories, and the shipped changelog already covers most packages that publish one.

- **Asking the test runner which tests are related, such as `vitest related`.** Rejected: only some runners offer it, each in its own form and none for pytest, while one import graph built from the source covers Node and Python the same way and can say why each test was picked.

- **Updating every failed snapshot after one look at the report.** Rejected: an intended header change and an unrelated footer break fail the same way, and accepting both hides the break in the new baseline.

- **Fixing what it finds.** Rejected: the execution policy, PATH, the registry, and git's global settings belong to the user, and a change there outlives the session; the tool names the fix and leaves it to them.

## Consequences

The agent learns about a broken edit one step later at most, and renames become one atomic call that the server resolves. Each watched call can now cost up to `afterEditBudgetMs` of extra wall time when a language server is slow; a check that runs out of budget reports what it found so far, and the end-of-turn check still runs. `lsp_rename` inherits the server's notion of the symbol: a server without `renameProvider` answers `LSP_UNSUPPORTED_OPERATION`, and a rename the server cannot see (a dynamic property access, a string key) is not made.

A repeated read now costs one short line, but only while the earlier result is still in context; after compaction the full text comes back once. A model that wants the text again for any reason can pass `fresh: true`. Reading by symbol depends on the language server's outline: a server that reports no symbols for a file, or none mounted, leaves `offset` and `limit` as the way in.

`patch` makes the larger edits one round trip instead of several, and its refusal of syntax-breaking changes moves that failure before the write. Tolerant matching can apply text to a spot the model did not mean when two blocks differ only in indentation; that case is reported as ambiguous rather than guessed. Declaration operations need a language server for the file; without one they fail and `replace` or `diff` remain.

`run_chain` turns a build-test-lint round into one call and one short answer. Steps share no shell state, since each is a fresh shell call, and a step the shell tool moves to the background counts as failed. The one-ask rule trusts the chain's own step list: a step the confirm rules would stop alone (a `git push`) still asks before the chain starts.

`web_fetch` answers are shorter on most pages, and a repeated read of the same page is instant. A page that keeps its text outside `main` and its only `article` loses that text until the model passes `full: true`, and a page that changes within the cache window keeps its earlier answer until `refresh: true`.

Subagents that fan out over the same files read each one from the backend once per version, which matters most where reads are slow (a sandbox over RPC, or WSL reading a Windows drive). The texts cost up to `readSharedCacheBytes` of memory per process and go when the root session is disposed.

`scout` replaces the first turns of listing folders and opening manifests with one call. The map is a snapshot: files added later appear only after `refresh: true`, and a manifest the line-based readers cannot follow (multi-line TOML values) is named without its facts.

`api_lookup` lets the model check a library's API against the installed version before writing code, which matters most after major releases the model has not seen. Declarations are read with patterns rather than a type checker, so an unusual layout can cut a signature short, and only Node and Python packages are looked up.

`trace_resolve` reads maps only from the workspace. A production trace whose maps live on a server must have the build in the workspace to be mapped; the frame is still shown with the file as found.

`data_peek` parses JSON and YAML whole, up to `maxParseBytes` (64 MB by default). A larger file is refused with that reason rather than read in part.

`bisect` sees only committed files: untracked files such as a `.env` or `node_modules` are not in its worktree, so a command that needs them sets them up in `setup`. A bisect longer than the shell tool's move-to-background wait moves to the background, and its report is then read raw with `job_output`.

`ci_doctor` compares errors by their text with numbers and ids taken out, so an error whose message changes between runs can read as new, and a test that fails on the default branch only sometimes reads as new when that branch's latest run passed.

`probe` strips TypeScript types without checking them, and Node and TypeScript share one process, so two tasks in one session that want separate state call `reset` between them. A live process holds memory until the session ends or it sits idle for `idleMs`.

`perf_profile` shows bundled or compiled code at the built file and line (`trace_resolve` maps them back), measures only the main thread of a Python process, and hides a project's own `sitecustomize` while it runs.

`codemod` takes two calls per change instead of one. `verify-before-finish` and `edit-diagnostics` treat a `codemod` call without `apply` as a preview, so only the applying call counts as an edit.

`migrate_check` turns the first round after an upgrade (finding the changelog, reading the right versions, grepping for each removed name) into one call. It reads only shipped changelogs, so a package that keeps its notes on the web returns `no-changelog`, and a listed line is a lead: a mentioned name can belong to another library.

`test_impact` follows static imports only: imports built at run time, `tsconfig` path aliases, and plugins loaded by name are not followed, so it tells the agent to run the whole suite before it finishes when a shared file changed.

A snapshot update after a UI change is checked in one call instead of opening each image. The tool judges pixels, not meaning, and does not align moved content, so a shifted block shows as changed regions.

A failure that points at the machine is diagnosed in one call instead of a string of `--version`, `where`, and registry commands. The check runs through the shell tool, so it asks once under stepwise approval, and it only knows the tools it looks for and those the call names.
