# Agent Note: Post-edit guards, one bounded ports tool, and glass surfaces over a real backdrop

Status: implemented

## Problem

Four costs showed up in normal sessions:

- A model that leaves a file that does not parse (or a type error next to its edit) finds out turns later, after spending model calls on work built on the broken file.
- A multi-line `edit` fails with "old_string was not found" when the model copies `read` output with its line numbers, stray trailing spaces, or a shifted indent. Each failure is a wasted model call.
- The model had a `checkpoint` tool although the harness already saves the pre-edit state before every file edit, and every checkpoint rewrote blobs it already held.
- `port_status` and `port_free` took one port at a time, printed no process detail, and could not offer a free port.

On the client, the glass surfaces did not look like glass: the sidebar column painted an opaque fill, so the sidebar's translucent fill sat on a flat grey and the canvas aurora never reached it, and the aurora itself was too pale to read as a scene behind the glass.

## Decision

**Post-edit diagnostics guard** (`packages/guard/edit-diagnostics`). Before the first edit of a file in a turn, the guard snapshots its text. At `agent/turn-stopping` it checks each touched file and, when the edits introduced errors, steers the model once with one logged plugin message. The check has three tiers:

- Syntax, with fast parsers. In process: the TypeScript parser for scripts, `JSON.parse` for `.json`, the TypeScript JSON reader for JSON dialects with comments, `js-yaml` for YAML (a custom tag such as `!!js` is not an error), `smol-toml` for TOML, and a bracket, string, and comment scanner for CSS. With the interpreter when installed: Python's `ast` and, off Windows, `bash -n`, run on a private temporary copy of the text through `ctx.subprocess`. An error counts as new only when its message is absent from the pre-edit text.
- Imports and importers, with no language server. An edited script's new relative imports must resolve to a file. An export the edit removed (named, default, or used as `ns.name`) is reported where another file in the same package still imports or uses it. The package is the nearest folder with a `package.json` or `tsconfig.json`; the search lists at most `maxScanFiles` script files for `scanBudgetMs` and reads only files whose text contains the edited module's name.
- Types, from `ctx.lsp` when a provider is mounted: only `error` severity. In the edited file the first check reports errors within three lines of the changed span, because there is no earlier baseline; later checks report fingerprints (code and message) not seen at the previous check. In importers, an error counts when its line uses a name whose export signature changed (signature text, not body, is compared).

A failed or absent language server adds nothing. `maxContinuations` (default 2) bounds consecutive steers; the guard is mounted in the base bundle.

**Edit recovery** (`packages/fs/fs-local/src/repair.ts`). When `old_string` is absent, `applyLiteralEdit` looks for one block of whole lines that equals the multi-line `old_string` after trimming each line and removing `read` line-number prefixes. A unique block is replaced, and the replacement is re-indented from the model's first-line indent to the file's. A single line, a repeated block, or no block keeps the original error. `edit` and `multi_file_edit` share it through `ctx.fs.editText`.

**Checkpoints are harness-only.** The model-facing `checkpoint` tool is removed; `checkpoint_list`, `checkpoint_diff`, and `checkpoint_restore` remain. Saving a blob that already exists is skipped and the tree is written compactly.

**One `ports` tool** replaces `port_status` and `port_free`. With no arguments it lists a bounded page of listening ports (`limit`, `offset`; whether each is reachable beyond loopback) and the first free ports from `from`. With `ports: [...]` it reports, per port, the owner, command line, parent pid, start time, and open connections. `action: "free"` stops listeners of at most five named ports and still refuses the harness and its parent. Cordis tools stay in the `creator` preset only.

**Glass surfaces.** The sidebar column is transparent so the body aurora reaches the sidebar's own translucent fill. The aurora has four pools of light in each theme; the fill is a diagonal falloff plus one specular streak; the edge shadow is bright at the top-left and faint at the bottom-right. No surface that hosts fixed-position children uses `backdrop-filter` (the sidebar, the composer card, and the right panel keep their documented exception), so the look comes from the visible aurora and the fill, not from blur. Floating menus keep their blur; the per-group activity chips lose theirs. The fills become opaque surfaces under `prefers-reduced-transparency` and high contrast. The motion scale is defined once (`--ta-dur-1..4`, `--ta-ease-*`) and the older names alias it, so reduced motion now zeroes both. The composer spotlight writes its custom properties once per animation frame.

## Alternatives considered

**Run the language server before the first edit to get a baseline.** Rejected: it adds the push-diagnostics wait to the first edit of every file, and the provider may read the file after the edit lands. The changed-span rule costs no query.

**Roll the edit back on a syntax error, as `edit-validation` does for configured commands.** Rejected: a multi-step refactor passes through broken states, and a steer at the end of the turn lets the model finish the sequence first.

**Report every diagnostic of a touched file.** Rejected: files with existing errors would produce the same message on every turn.

**Fuzzy matching inside lines.** Rejected: whole-line blocks are the only case where trimmed equality proves the match; partial lines cannot be told from a different line.

**Keep `checkpoint` for the model.** Rejected: the harness saves the state before each edit, so a manual call only duplicates it and teaches the model to spend calls on it.

**Separate `port_status`, `port_free`, and `port_list` tools.** Rejected: three schemas in every request for one workflow; the action and `ports` arguments cover it.

**An SVG displacement filter for refraction.** Rejected: it works only in Chromium and re-renders the backdrop on every frame it moves.

**Blur the backdrop on the sidebar and the composer.** Rejected: `backdrop-filter` makes the element the containing block of its fixed-position descendants and trapped the Settings dialog inside the sidebar. A blur layer on a pseudo-element would avoid that, but nothing scrolls behind either surface, so it would blur a smooth gradient for no visible gain.

**Find importers across the whole workspace.** Rejected: reading every script on each turn costs more than the check is worth; one package is where nearly all relative importers live.

**Run every language through the language server.** Rejected for syntax: a server is optional and slow to start, while the parsers answer in milliseconds and need no setup.

## Consequences

Edits that break syntax, imports, or a package-local export are corrected in the same turn without the model hunting for the cause. The first semantic check of an edited file can miss a type error far from the edit, and the guard checks only files the file-editing tools named. A recovered edit changes lines the model did not type exactly, which is visible in the diff card but not stated in the tool result.

The base bundle gains a dependency on `typescript`, loaded lazily on the first touched script. The tool catalog loses `checkpoint`, `port_status`, and `port_free` and gains `ports`.

The aurora now reaches the sidebar, so text contrast there depends on aurora lightness; the pools stay under 0.55 alpha at lightness 0.88 or more on the light canvas and under 0.42 on the dark one. Importer detection misses package-name imports, `require`, and dynamic `import()`, and signature changes in importers are visible only through a language server. The guard adds `js-yaml` and `smol-toml` as dependencies.

## Verification

Focused specs cover the guard (steer once, silence for pre-existing errors, the changed-span rule, repeated errors, a failing provider, every parser, the import graph, removed exports with named, default, and namespace uses, unresolved imports, and language-server errors in importers), edit recovery, the checkpoint helpers, and the `ports` tool against real `netstat`, `tasklist`, and PowerShell on Windows. The client specs, the token palette spec, the host and client type checks, and `verify-workspace` pass. No screenshot of the glass was taken; its look is judged from the CSS.
