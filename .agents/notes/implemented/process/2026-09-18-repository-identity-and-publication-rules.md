# Agent Note: Point the repository identity, the docs URL, and the publication rules at the real repository

Status: implemented

## Problem

Four values still described a repository that does not exist, and the gates that police publication had a rule the repository could not satisfy.

The issue-management bot built every API call from `config.json`, which named `repository: traceragent` while the repository is `TraceAgent`, and carried the upstream team's time zone. The README advertised a documentation URL at `traceragent.github.io/traceragent/`, which names both a nonexistent owner and a nonexistent repository. The `constraints` gate reported twelve violations, nine of them on vendored packages that cannot satisfy it.

Each of these is a fact about the owner's GitHub account rather than something derivable from the source, so they could not be fixed by inspection. The owner supplied the repository identity, the time zone, and the intent to publish a documentation site.

## Decision

### The bot points at the real repository and the owner's time zone

`.github/issue-management/config.json` names `repository: TraceAgent` and `projectTimeZone: America/Santo_Domingo`. The two workflows that mint the GitHub App token pass `owner: TraceAgent` and `repositories: TraceAgent` to match. `projectTitle` and `projectNumber` stay as they are: the title must equal the Project's real title, which the repository cannot reveal.

The gate and the repository disagreed about whether the repository name is case-sensitive. It is not, for GitHub repository lookup, which is why the previous spelling worked. Correcting it removes a coincidence rather than fixing a break.

The time-zone change moved one test. `initializes every referenced Issue only for a PR opened event` pinned `2026-08-28` for an instant that is still the previous day in Santo Domingo (UTC−4) while already the next day in Shanghai (UTC+8). The test now derives its expected date from `projectDate()`, so a future zone change moves the expectation with the behavior, and two added assertions pin the day boundary in both zones.

### The documentation URL is stated, not linked

The README says a GitHub Pages site is planned at `https://Eddym06.github.io/TraceAgent/` and that the `docs/` tree is the reference until it is published. The URL is written as inline code rather than a link, because a link to a site that does not exist yet is a broken link in the first thing a reader sees.

The previous URL was wrong in both segments. A Pages URL is `https://<owner>.github.io/<repository>/`, and `traceragent` is neither the owner nor the repository. The deploy workflow confirms the shape: it reads `steps.pages.outputs.base_path` from `actions/configure-pages`, which derives the path from the repository GitHub actually serves.

### The vendored packages are exempted where the gate already intended to exempt them

`checkWorkspaceManifest` computed a `vendoredPackages` membership test and returned early for those names, under a comment stating that the vendored framework publishes publicly "because outside consumers install them". That early return sat *after* the release-member check that requires `repository.url` to equal this repository's URL, so it never ran for the packages it names.

The nine `vendor/` packages declare `deepseek-ai/deepseek-harness`, which is their true upstream, and `vendor/README.md` records that the sync procedure deliberately drops the `repository` field. A vendored copy must describe where its source came from, and the gate must not ask it to claim this repository publishes it.

The exemption moved above the publication checks. The alternative — editing `vendor/` manifests — would contradict the vendoring policy and be undone by the next sync.

Four packages that this fork added had no `repository` field at all; they gained one, since they are publishable and npm consumers need to find their source. `inter-agent` declared `lib/types/**/*.js` in `files` where the gate requires exactly `["lib/index.js", "lib/types/**/*.d.ts"]`, and now declares that.

### The runtime closure and the invariant reasons were completed

Two further pre-existing defects surfaced once `hygiene` could run to completion. The four packages this fork added appear in the shipped presets but were absent from the Python runtime's dependency list, so `verify-runtime-closure` reported the graph as open; they are now declared and it reports `139 workspace packages form a closed runtime dependency graph`. Four package READMEs never stated why they publish no invariant companion, which `verify-package-invariants` requires; each now carries the sentence with its own reason.

`verify-vendor-rescope` reported residue in two files that the Phase 1 work added. The bare token `cordis` is also an agent-preset id, not only a package name, and the script already keeps a list of files where that ambiguity makes the generic rename wrong; these two were missing from it.

## Alternatives considered

**Edit the `vendor/` manifests to name this repository.** Rejected because it asserts something false about a pinned upstream copy and because `vendor/README.md` states the sync procedure removes that field. The next sync would revert the edit, and the policy that owns vendoring would be contradicted either way.

**Change the gate's expected URL to the upstream one so `vendor/` passes.** Rejected because it would also let every publishable package name the wrong source. The gate's expectation is right for release members; only its placement was wrong.

**Remove the documentation line from the README until the site exists.** Rejected because a README should announce where its documentation lives. Stating the planned address without linking it keeps the intent visible and adds no broken link.

**Guess the repository name in lower case, since GitHub accepts either.** Rejected because the owner confirmed the declared name. Matching the declared value removes a coincidence that would break the moment anything compares the strings rather than asking GitHub.

**Leave the time-zone test pinned to a literal date.** Rejected because the date is a consequence of a configured value, and a literal re-encodes that consequence in two places.

## Consequences

The bot addresses the repository and the time zone the owner actually uses, and the README states where its documentation will live rather than pointing at an owner who does not exist.

The `constraints` gate passes with exit 0 and its spec stays green at 12 tests, because the exemption now reaches the packages it was written for. `hygiene` went from four failures to one.

One failure remains, and it is the environment rather than the content. `verify-node-next-types` links every workspace package into a temporary consumer with `symlinkSync(dir, 'dir')`, which needs elevation on Windows and returns `EPERM`; its handler reports that as a typecheck failure. Reproducing the gate with directory junctions instead of symlinks links 282 packages and compiles with exit 0, so the declarations are consumable and the link technique is what fails.

The four values corrected here are facts about the owner's account. A future rename of the repository, a different Project, or a different time zone changes them again, and none of them is inferable from the source tree.

## Testing

`pnpm run test:issue-management` passes 34 of 34, including the updated day-boundary assertions for both zones. `pnpm run constraints` and `pnpm vitest run scripts/check-workspace-constraints.spec.ts` pass. `pnpm run verify-runtime-closure`, `pnpm run verify-package-invariants`, and `pnpm run rescope-vendor:check` pass. `pnpm run hygiene` reports 15 of 16 gates passing, the exception being the Windows symlink technique above. `pnpm run test:docs` passes all 16 gates and `pnpm run typecheck` exits 0.
