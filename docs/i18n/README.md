# Bilingual documentation

English | [中文](README.zh.md)

This repo's documentation is written in English or Spanish only. Every document in scope is English; the Simplified Chinese counterparts it once required are **frozen**: they stay in the tree as historical artifacts, and no new one is written. This page defines the frozen-corpus policy, the checks that still run, scope, and exclusions; [translation-rules.md](translation-rules.md) documents how the pairs were translated historically; [terminology.md](terminology.md) is the frozen terminology record.

## The frozen corpus

- **New documentation is English or Spanish.** Naming, prose, comments, prompts, and diagnostics use one of those two languages. There is no translation duty: editing an English document never obliges anyone to touch a Chinese counterpart.
- **Existing Chinese counterparts are historical artifacts.** They stay in the tree and are never extended, regenerated, or hand-edited. Their consistency records (`foo.i18n.yaml`) are equally frozen and no longer need to match the English side.
- **The freeze is recorded, not implied.** `scripts/translation-pairing.manifest.json` lists every frozen document pattern in its `frozen` field. A document is frozen because a pattern names it — not because some counterpart happens to be stale.
- **Frozen is not excluded.** An `excluded` document must have no Chinese counterpart and no record, and adding one is an error. A `frozen` document may keep both, and neither is checked.

The Chinese files that remain are recoverable history, not a maintained mirror. Treat them as read-only background: cite them if useful, but never treat a Chinese statement as current authority for an English document that has since changed.

## The pairing contract

These rules built the frozen corpus. They document how an existing Chinese counterpart was produced and how it may be read; they no longer create a duty to translate.

- **Both languages carried equal authority.** A document could be authored in either language first, and the counterpart was translated from it. For the frozen artifacts that remain, neither file outranks the other as history, but only the English side reflects current product behavior.
- **A pair was three sibling files.** The English `foo.md`, the Chinese `foo.zh.md`, and a consistency record `foo.i18n.yaml`, all in the same directory. No locale directories, no separate translation repo, no interleaved bilingual files.
- **The consistency record.** `foo.i18n.yaml` holds the full git blob hash of each side as of the last time the two were confirmed to say the same thing:

  ```yaml
  foo.md: 3f786850e387550fdab836ed7e6dc881de23001b
  foo.zh.md: 89e6c98d92887913cadf06b2adb97f26cde4849b
  ```

  Blob hashes, not commit hashes, so the record is computable for files edited in the same PR (`git hash-object foo.md`) and consistency is a pure content comparison. The recorded hashes recover the exact last-confirmed text of either side. For a frozen pair the record is a historical pointer only: it is neither verified nor updated. The [automatic pairing merges Agent Note](../../.agents/notes/implemented/process/2026-08-08-automatic-translation-pairing-merges.md) owns the merge mechanism that maintained these records while the corpus was live.
- **Language switcher.** The Chinese file links back immediately after its H1 heading with `[English](foo.md) | 中文`. An authored English file reciprocates there with `English | [中文](foo.zh.md)`; a listed generated English source omits that line so it remains byte-identical to generator output. Existing switchers stay as written.
- **Structure mirrored the counterpart.** Heading depths and order, list kinds, ordered-list starts, list item counts, table row and column counts, semantic link targets with exact query/fragment suffixes, and verbatim code blocks matched one to one across a live pair. Frozen pairs are exempt: an English document may drift freely from its Chinese counterpart. See [translation-rules.md](translation-rules.md) for the preservation rules that applied. Existing Markdown gates still apply to `.zh.md` files unchanged (`verify-md-wrap`, `verify-md-links`).

## The gate: verify-translation-pairing

`pnpm run verify-translation-pairing` (part of `doc-sync`, which contributors run locally for documentation changes and CI runs exhaustively) enforces the frozen-corpus policy mechanically:

1. Every document in scope obeys its manifest classification. A document is `excluded`, `frozen`, or live; the manifest is the only place that decision lives. README discovery is case-insensitive on the basename, so `missions/readme.md` is in scope alongside the other documentation roots.
2. A joined or newly live pair artifact that exists at all is complete and consistent: all three files present, each side's current blob hash equals the recorded one, the Chinese side and every authored English source carry their language switchers (listed generated English sources are exempt), every ordinary relative document link uses its source side's target locale, and the structural signatures match in order — heading depths, verbatim code blocks (info string and content), table row and column counts, list kinds, ordered-list starts, item counts, and semantic link targets with exact query/fragment suffixes apart from the switcher. In this repository every document is frozen, so these checks apply to no pair today; they still guard any document later added to the live class.
3. Files listed as `excluded` have no `.zh.md` and no `.i18n.yaml` at all. Frozen documents may keep both, unchecked. Archived Agent Notes under `.agents/notes/archived/` are outside this gate; their dedicated verifier requires and seals the complete existing triplet instead.

Source-oriented code gates consume an exact `.zh.md` fence sequence as a derivative of its unsuffixed sibling instead of compiling or manifesting the same code twice. The sequence must match in length, order, fence kind, and byte-exact body; otherwise both copies remain independently checked and the pairing gate reports the structural mismatch.

`pnpm run verify-translation-pairing --list` prints the current pairing state of every document in scope — missing, out-of-sync, or ok. It never fails; `missing` and `out-of-sync` rows identify violations that the normal check rejects.

`pnpm run verify-translation-pairing <pair...>` names pairs explicitly for a scoped check. The no-argument corpus-wide form is what `doc-sync` and CI run.

The practical rule this gate creates: **write in English or Spanish, and leave the frozen Chinese artifacts alone.** Editing an English document never obliges a translation, a re-record, or a matching Chinese edit. A new document gets no `.zh.md` and no `.i18n.yaml`.

The gate's limit, stated plainly: **it checks classification and, for a live pair, structure and recorded hashes — never whether a text is accurate, well-termed, or natural.** Review owns that judgment, per [translation-rules.md](translation-rules.md).

## Scope and exclusions

**Scope**: the root `CONTRIBUTING.md`, `BRAND_GUIDELINES.md`, and `SAFETY.md` documents, every non-vendor README, and every active document under `.agents/notes/**`, `docs/**`, and `python/**`. README matching is case-insensitive on the basename and covers future directories without another manifest edit. Dependency and ignored build-output trees and the archived `.agents/notes/archived/` tree are discovery exclusions.

Generated English references and graphs are the English source of truth, and their freshness gates enforce that independently. Generators never write or check `*.zh.md` or `*.i18n.yaml` files ([rule](../../scripts/translation-pairing-record.ts)). Their Chinese counterparts are frozen, so regeneration that changes English leaves the Chinese side behind — that divergence is expected and goes unreported. Generated English sources omit the language switcher that ordinary authored sources carry, because adding it would make the generator stale; frozen Chinese counterparts keep whatever switcher they have.

**Excluded** (never paired, and the gate rejects a `.zh.md` or `.i18n.yaml` for them):

- [cordis-api/inherited.md](../cordis-api/inherited.md) — generated without a reviewed Chinese counterpart, so both website locales project the English source.
- `docs/AGENTS.md`, `.agents/notes/**/AGENTS.md`, and their `CLAUDE.md` instruction symlinks — agent instructions, maintained in English only like the root `AGENTS.md`.
- `docs/i18n/terminology.md` and [style-samples.md](style-samples.md) — both are bilingual by construction.
- [translation-prompt.md](translation-prompt.md) — the automated pipeline's prompt template; its body is machine-consumed verbatim, so a paired translation would change pipeline behavior.
- [review-ownership/README.md](../../.github/review-ownership/README.md) — repository-internal approval policy maintained in English only.
- `.agents/notes/archived/` — frozen historical triplets. [`verify-archived-agent-notes`](../../scripts/verify-archived-agent-notes.ts) validates their completeness and content seals.

**Universal requirement**: every document in scope is written in English or Spanish. [scripts/translation-pairing.manifest.json](../../scripts/translation-pairing.manifest.json) records the frozen patterns in its `frozen` field and the non-pairing documents in `excluded`; there is no per-file rollout list or date cutoff.

## Division of labor

A working agent writes English or Spanish directly and does not translate, generate a briefing, or delegate to a subagent. The [dsh-translate-docs](../../.agents/skills/dsh-translate-docs/SKILL.md) workflow and [translation-prompt.ts](../../scripts/translation-prompt.ts) remain in the tree as the machinery that built the frozen corpus; they are inactive, not deleted. Review owns terminology and accuracy for everything written from here.
