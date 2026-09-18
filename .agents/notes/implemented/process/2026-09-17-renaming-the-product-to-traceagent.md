# Agent Note: Rename the product to TraceAgent

Status: implemented

## Problem

The fork renamed the product from its upstream name to `TracerAgent`, and that rename missed the intended spelling: the product is `TraceAgent`, one word rather than two. The wrong form reached 324 files and 512 occurrences, including the `User-Agent` token sent to the DeepSeek API, the ACP wire identity, the desktop application name, and the Python distribution names, so the misspelling was externally observable rather than a local label.

Two constraints make the correction more than a text search. First, several occurrences of the string are not this product: a third-party repository referenced from the documentation, a documentation URL, a BibTeX citation key, and author paths in post-mortem evidence all happen to contain the same letters, and rewriting them would turn working references into broken ones. Second, some files are deliberately outside the rename: legal attribution, pinned upstream sources, and the frozen Agent Note archive. A blanket replacement would corrupt all of them.

## Decision

Every occurrence of the product name in tracked files becomes `TraceAgent` or `traceagent`, except for the files and substrings listed under Protection below. The rename covers 392 files and 769 occurrences.

### What moved

| Surface | Before | After |
|---|---|---|
| Product name in prose, comments, and JSDoc | `TracerAgent` | `TraceAgent` |
| GitHub repository and package `repository` fields | `Eddym06/TraceAgent` | unchanged |
| ACP wire identity | `traceragent-acp` | `traceagent-acp` |
| SDK runtime executable family | `traceragent-sdk-runtime-<platform>-<arch>` | `traceagent-sdk-runtime-<platform>-<arch>` |
| Python distributions | `traceragent-sdk`, `traceragent-runtime-bin` | `traceagent-sdk`, `traceagent-runtime-bin` |
| Desktop application and artifacts | `TracerAgent.app`, `TracerAgent.exe`, `traceragent-<version>-<os>-<arch>` | `TraceAgent.app`, `TraceAgent.exe`, `traceagent-<version>-<os>-<arch>` |
| Web manifest, document title, desktop locale strings | `TracerAgent` | `TraceAgent` |
| Provider request identity headers | `x-traceragent-*`, `traceragent/<version>` | `x-traceagent-*`, `traceagent/<version>` |

The header rename has its own record because it changes what leaves the machine: the [provider request identity decision](../architecture/2026-09-17-provider-request-identity-headers-follow-the-renamed-product.md) owns the contract change and its cost.

### What did not move

**The npm scope and the CLI binary.** `@deepseek-ai/dsh-*` and `dsh` stay exactly as they are. They name 296 workspace packages, the lockfile, and every documented invocation; renaming them would break the dependency graph to change a string no user reads as the product name.

**The Python import modules.** `deepseek_harness` and `deepseek_harness_runtime` stay, while the distributions above move. The distribution name is what a user installs; the import path is what existing code already imports, and renaming the directory tree would break imports for a cosmetic gain. The `deepseek` project name is likewise unchanged.

### Protection

Three kinds of occurrence survive by design, and the rename is written so it cannot touch them.

**Files excluded whole.** `LICENSE` carries legal attribution. `.agents/notes/archived/**` is a frozen archive whose triplets are hash-verified, so editing one fails `verify-archived-agent-notes`. `vendor/**` holds pinned upstream copies whose bytes are part of the vendoring contract. `Completdo.md` reports on this rename, so the old name is its subject rather than a label to update. Three GitHub configuration files name an owner and repository identifier whose correct value is unresolved, and they are discussed under Open questions.

**Substrings protected wherever they appear.** Each is a reference to something that is not this product:

| Protected text | What it is |
|---|---|
| `github.com/traceragent/turtle-ui`, `traceragent/turtle-ui` | a third-party repository used as a working example of a git-installed plugin |
| `traceragent.github.io/traceragent/` | the documentation URL published in the README |
| `traceragent2026` | a BibTeX citation key |
| `/Users/tn.shen/Documents/traceragent-gui-master/test` | an author path recorded as post-mortem evidence |
| `/Users/qyj/work/traceragent`, `--Users-qyj-work-traceragent--` | a fixture input and its expected project key |
| `TracerAgent.Runtime_Bin` | a Python dependency name inside a third-party-notices test fixture |
| `traceragent#1406` | an issue reference in a browser regression comment |
| `workspace/traceragent/packages/client/ui-primitives/src/markdown/render.tsx/` | an unbroken path-like token whose whole purpose is to exercise markdown wrapping, so its exact spelling is the assertion |

**Regenerated, not edited.** `THIRD_PARTY_NOTICES.md` is gate-checked output of `scripts/gen-third-party-notices.ts`. The rename updated the generator's three product-name strings, and running the generator rewrote the same three lines in the file. Its regeneration changes no third-party name, license, or link: the diff touches only this product's name and the name of this product's own Python distribution.

### Consequence for the local checkout

`scripts/install-lefthook.mjs` verifies an ownership marker before it may replace the hooks directory, and that marker records the owner as a literal string. Renaming the string made the installer reject the marker an earlier run had written, so `pnpm install` failed until the marker was updated to the new owner. The same applies to the worktree-scoped `merge.dsh-translation-pairing.name` value, which the installer refuses to replace when it differs from the expected one.

Both values live under `.git/`, which is never committed, so no repository state carries the old spelling. A contributor with an existing checkout hits the same refusal on their first install after this change and must update those two local values, or remove `.git/dsh-hooks` and let the installer recreate it. This is recorded rather than fixed in code because relaxing the comparison would weaken the guard that stops the installer from overwriting hooks it does not own.

## Alternatives considered

**A blanket search-and-replace over the whole tree.** Rejected because it corrupts all three protected classes: it rewrites the third-party repository and documentation URL into non-existent addresses, edits the frozen archive, and changes what the legal-attribution file claims. The rename is expressed as a replacement with a protection list precisely so the excluded cases are auditable rather than incidental.

**Rename the npm scope and the CLI binary too.** Rejected because they are load-bearing and not user-facing as a product name. The scope appears in 296 package manifests and the lockfile, and `dsh` appears in every documented command and in packaged profiles; the change would risk the dependency graph and the published CLI for a string that never reads as the product's name.

**Rename the Python import modules with the distributions.** Rejected because it breaks every existing `import deepseek_harness` for no user-visible gain. Distribution names appear in install commands and package indexes, where the product name matters; import paths appear in code, where compatibility matters more.

**Edit the generated third-party notices by hand instead of regenerating.** Rejected because the file is gate-checked output. Editing it would leave the generator disagreeing with its own artifact, and the next regeneration would revert the change.

**Leave `Completdo.md` to the automated rename.** Rejected because that file's subject is the rename itself. Rewriting it would produce lines that claim the product was renamed from `TraceAgent` to `TraceAgent`.

## Consequences

The product name is now spelled consistently across prose, wire identities, artifacts, distributions, and the desktop application, and the third-party references that happen to share its letters still resolve.

The rename reaches generated artifacts that must be regenerated rather than edited, and each was regenerated with its own command: the configuration catalog, the third-party notices, and the distribution metadata. The Cordis catalog and the tool catalog were checked and needed no change, and no snapshot sidecar needed regeneration because the two renames that reach recorded transcripts are wire identities that the fixtures already carry.

`THIRD_PARTY_NOTICES.md` now differs from its committed bytes in exactly the three lines that name this product. The file was originally protected from the rename as legal attribution, but the generator that owns it had been updated, so leaving the file stale would have made the gate report it as outdated. Regenerating it changed no attribution.

## Open questions

Three GitHub configuration files name an owner or repository named `traceragent`, and their correct value depends on facts this repository cannot establish:

- `.github/issue-management/config.json` declares `organization: Eddym06` with `repository: traceragent`, while the git remote is `Eddym06/TraceAgent`.
- `.github/workflows/issue-lifecycle.yml` and `.github/workflows/issue-policy.yml` pass `owner: traceragent` to the GitHub App token action.

The organization and the remote name disagree, so either the repository was renamed and these files were missed, or a separate owner or repository named `traceragent` exists and is intentional. Guessing either way rewrites a workflow's identity, so all three keep their current value and are flagged for the operator to decide.

The README's documentation URL and the third-party repository reference in the plugin-publishing guide could not be verified: fetching them returns HTTP 404, but the same fetch of this repository's own URL also returns 404 because the repository is private, so the fetch cannot distinguish "does not exist" from "not publicly readable". Both keep their current spelling.

## Testing

`pnpm run typecheck` passes, `pnpm run test:docs` passes all sixteen gates, and the generated catalogs report up to date. The Python suite passes with 112 tests against the renamed `traceagent-sdk` and `traceagent-runtime-bin` distributions, which is the surface where the renamed artifact names are actually installed and imported.

The unit suite's remaining failures are the same environment causes as before the rename, with no name in any failure text: the failing set is 82 of 21365 against 77 before, and the three files that newly failed were each re-run in isolation and pass, as does the flaky `lsp-stdio` pair.

Recorded-session snapshots cannot be verified on this host for reasons that predate the rename. Two causes are visible in the failures and neither is a name: three tool-schemas sidecars are symlinks in the git index but plain text files in a Windows checkout, so the suite reads the link target as JSON and fails with `Unexpected token '.'`, and `bash` is absent on Windows so a recorded `bash` call replays as `UNKNOWN_TOOL`. The refresh must run on POSIX, and no snapshot in this change was refreshed.
