# Agent Note: Gate repairs after the TraceAgent rename

Status: implemented

## Problem

The rename from the `dsh`/`@deepseek-ai` vocabulary to `@eddym06/traceagent-*` left several gates checking names that no longer exist. The vendor-sync expectations named `@deepseek-ai`, the package-license npm script pointed at a file that had been renamed, README links pointed at catalog anchors the generators now emit under a different slug, five packages had no README at all, and four package manifests disagreed with the constraints and dependency rules. `doc-sync`, `hygiene` and the package-README gates therefore failed on a clean `main`, so no branch could merge through them.

## Decision

Repair the gates to the current vocabulary instead of working around them. Catalog links now use the generated anchor (`#eddym06traceagent-<name>`), the license script is registered under its existing file name, and the vendor-sync expectations and postconditions name `@eddym06`. The four packages without a README (`ui-settings-memory`, `fs/tool-extras`, `host/agent-memory-manager`, `session/workspace-merge`) and the new `ui-sidebar-context` gained a package-reference README with the gated Model Experience, limitations, and Dev Note sections; packages that own no model surface were added to the audited sentence list, and the product name joined the untranslated-literal list the client-copy gate consults. `./service` joined the subpath artifacts the publication-files rule derives from exports, and the runtime closure gained the preset plugins and workspace peers it requires. Agent Notes that predate the format received their required sections.

## Consequences

`pnpm run test:docs` (16 gates) and `pnpm run hygiene` (17 gates) pass on this tree, so a branch can merge on green checks instead of inheriting a red baseline. Three gate definitions now derive their expectation from the manifest rather than a hand-written list (`./service` files, the audited model-experience sentences, the untranslated literals), which keeps the next subpath or product name from needing another manual repair. The recorded-session snapshots still fail on Windows with the browser-replay fixtures, exactly as they do on `main`; that lane remains owned by the POSIX jobs.

## Alternatives considered

**Leave the red baseline and merge with known failures.** Rejected: a red baseline hides the next real regression and makes every branch prove which failures are its own.

**Rewrite the generated catalogs to keep the old anchors.** Rejected: the anchor follows the package name, and the old name is gone from every manifest.

**Dispatch the license gate to a new script name instead of registering the existing file.** Rejected: the file already carries the current name, so the missing piece was only the npm script entry.
