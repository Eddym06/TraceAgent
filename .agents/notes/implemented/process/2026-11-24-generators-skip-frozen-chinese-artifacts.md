# Agent Note: Generators neither write nor check frozen Chinese artifacts

Status: implemented

## Problem

`gen-module-graph` and `gen-cordis-catalog` (also run as `gen-cordis-api`) still rendered `docs/module-graph.zh.md`, `docs/module-graph.i18n.yaml`, and the `*.zh.md` side of every `docs/subsystems/` page. [The bilingual policy](../../../../docs/i18n/README.md) freezes those files and forbids editing them, so each `--check` reported them stale and could only be satisfied by writing new Chinese text.

## Decision

Both generators emit English artifacts only. `renderModuleGraph` has no Chinese locale, `computeOutputs` in `scripts/gen-cordis-catalog.ts` injects each region into the English page alone, and the pair re-recording helpers (`maybeRecordPair`, `localizePageRegion`) and their spec are deleted. `scripts/translation-pairing-record.ts` owns the rule: `isFrozenChineseArtifact` matches `*.zh.md` and `*.i18n.yaml`, and `assertNoFrozenChineseOutputs` makes both generators throw if any computed output matches, so a later change cannot reintroduce one. Existing frozen files stay in the tree untouched. `gen-doc-graphs` and the other generators never produced such files.

## Alternatives considered

**Regenerate the four stale frozen files once.** This turns the checks green but writes new Chinese, which the owner rejected, and the checks go red again at the next English change.

**Keep generating Chinese and exempt a list of frozen paths from `--check`.** The generator would still write Chinese on regeneration and the list would need an edit for every new page.

**Filter frozen paths from `--check` only.** `gen-*` without `--check` would keep rewriting frozen files.

**Remove the generators' Chinese output and add no guard.** Smaller, but nothing stops a future edit from emitting a frozen path again; the shared assertion costs one call per generator.

## Consequences

- Regenerating never changes a `.zh.md` or `.i18n.yaml`; the generated English region may drift from the frozen Chinese copy, which is expected.
- The `.i18n.yaml` of a frozen subsystems page is no longer refreshed after a region write; it is a historical pointer only.
- `verify-package-dependencies --fix` rewrites only `docs/module-graph.md`.
