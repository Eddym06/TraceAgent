# Agent Note: verify-type-equiv ignores frozen Chinese documents that drifted

Status: implemented

## Problem

`verify-type-equiv` treats a `.zh.md` as a derivative of its English sibling only when every type-equivalence block is byte-identical. Once an English block changes (a new `FsErrorCode` member, a new `Session.append` overload), the whole `.zh.md` falls back to primary blocks, which have no manifest entry, and the gate fails on files that [the bilingual policy](../../../../docs/i18n/README.md) freezes and forbids editing.

## Decision

After pairing, `scripts/verify-type-equiv.ts` drops every non-derivative `.zh.md` block before the manifest check. A byte-identical `.zh.md` remains a counted derivative; a drifted one is ignored as a frozen artifact. English blocks are unchanged: each still needs a manifest entry and must match source structure and JSDoc.

## Alternatives considered

**Manifest entries for the drifted `.zh.md` blocks.** The entries would be checked against source and fail on the stale blocks, and the files cannot be edited to fix them.

**Regenerating or hand-editing the Chinese documents.** The freeze policy forbids both.

## Consequences

- An English type block can change without touching its frozen Chinese copy.
- A drifted `.zh.md` block is no longer checked against source at all; its staleness is expected and unreported.
- `gen-cordis-catalog` and `gen-module-graph` no longer emit or check frozen Chinese outputs ([note](2026-11-24-generators-skip-frozen-chinese-artifacts.md)).
