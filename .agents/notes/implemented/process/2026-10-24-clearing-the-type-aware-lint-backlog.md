# Agent Note: Clearing the type-aware lint backlog

Status: implemented

## Problem

`pnpm run lint` reported 39 errors across fourteen packages. They were a mix: real dead conditions, library declarations that disagree with runtime (`JSON.stringify` on `undefined`, Playwright's `asElement`), wire records typed as if every field were present, services read without their augmentation imported, and `async` methods with nothing to await.

## Decision

Each category is fixed at its cause rather than silenced.

**A service read needs its augmentation.** `tool-fs-search` read `ctx.get('sandboxPolicy')` and `ctx.get('approval')` without importing the packages that declare those services, so both reads were `any`. Both augmentations are now imported as types; the package already depended on them.

**A library that lies about its answer gets a named wider type.** `JSON.stringify(undefined)` answers `undefined` while its declaration says `string`, and Playwright's `asElement` answers nothing for a primitive handle while the declaration says it always answers an element. `jsonText` in `tool-browser/src/tools.ts` and `elementHandleOf` in `tool-browser/src/session.ts` each declare the wider answer once, so the callers keep their real null checks instead of a comparison the type checker calls redundant.

**A wire record is typed as what arrives, not as what one form carries.** `normalizeDocumentSymbols` read a server record as `WireDocumentSymbol & WireSymbolInformation`, which claims both `range` and `location` are always present; the server sends one. The record is now `Partial<...>` of both, and `requireWireRange` takes `WireRangeInput`, whose ends are optional, so the runtime guards stand on their own type. `translated` behaviour is unchanged: the same records throw the same errors.

**`async` with nothing to await becomes an explicit promise.** Four tool executors and two Remote methods now return `Promise.resolve(...)`; `listEntries` resolves its work *inside* the promise, because a Remote answers a refusal by rejecting and a method that throws synchronously would escape the call.

**Dead conditions are removed.** `while (frontier.length > 0 && !truncated)` in `tool-lsp` never saw `truncated` true â€” every assignment breaks out of the loop first. `ui-jobs` guarded `ctx.sessions.list` although `ISessions` requires it; the plugin's test now mounts the snapshot face every sessions service provides instead of an empty object.

**One disable, justified.** `sandbox-policy/src/invariant.ts` validates loaded history through `session.snapshotEvents()`. The deprecation note keeps such readers unmigrated until a projection carries the same facts, so the call carries a one-line `oxlint-disable-next-line` naming that note. No other rule is disabled anywhere.

## Alternatives considered

**oxlint --fix across the tree.** It rewrites the brace style into shapes the same config then rejects, and it deleted assertions that carried real narrowing (mode widened to string, an element that could be undefined). Every fix here is a hand edit.

**Widen the library declarations in node_modules.** A local patch is lost on the next install and leaves the call sites leaning on a type only this machine has; the wider answer is declared once, in this repository, where a reader sees it.

**Disable no-unnecessary-condition for the wire parsers.** It would also silence the genuine cases those files contain, and the record shape is the real defect: Partial<...> describes what a server sends.

## Consequences

`pnpm run lint` reports zero errors and warnings. `tsc -b tsconfig.host.json` and `tsconfig.client.json` both pass, the touched packages' unit suites pass (`browser/tool-browser`, `fs/tool-fs-search`, `fs/tool-multi-file-edit`, `host/agent-memory-manager`, `memory/agent-memory`, `host/mcp-manager`, `core/agent`, `lsp/lsp-stdio`, `lsp/tool-lsp`, `preset/agent-presets`, `sandbox/sandbox-policy`, `client/ui-jobs`, `client/ui-chat`, `client/ui-sidebar-browser`), and `lsp-stdio`'s abort-timing case, which failed once under a parallel run, passes alone (167 tests).
