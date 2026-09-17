# Agent Note: The impact walk composes references and the outline

Status: implemented

## Problem

A model about to change a symbol needs to know how far the change reaches. `findReferences` answers where a name appears, which is necessary but not sufficient: a reference is a coordinate, not a symbol, so a list of coordinates cannot be walked outward. The model can see that `foo` is mentioned in nine places, but not that six of those are inside a function that is itself called from three more, which is the difference between a local change and a wide one.

The server query that would answer it directly is call hierarchy, which this seam does not expose and many servers do not advertise. Adding it would also answer a narrower question than the one that matters: a call graph omits an import, a type-only use, and a reassignment, and those are exactly the sites a rename or a signature change breaks.

## Decision

A second read-only tool, `impact`, walks references outward from a cursor and reports the named symbols a change reaches, with each symbol's distance in hops and the site that mentions it.

The walk composes two operations the seam already has, rather than adding a third:

- `findReferences` reports the sites that mention a symbol.
- `getFileOutline` names them. The innermost symbol whose extent contains a reference position is the symbol that reference lives in, and that name is what the next hop asks about.

Neither half works alone, and together they cover strictly more than a call graph: every reference is a step, so an import or a type-only use is reported as impact even though it is not a call.

- **The traversal is breadth-first.** `depth` is the shortest hop count and the reported order is nearest first, because a model deciding whether a change is local reads the farthest depth first.
- **Identity is the document plus the identifier's start.** A symbol already entered is never re-entered, which is also what makes a mutually recursive reference graph terminate rather than run to the query timeout.
- **Documents are identified by path, not URI.** A location arrives as a `file:` URI and a query takes a path, so the graph converts each URI through the provider's own canonical workspace URI. One identifier form is what keeps a file reached through a reference and the same file named directly as a single node, and it avoids applying host-platform path rules to a symlinkable process path.
- **A partial answer says it is partial.** `truncated` reports that the walk hit `maxImpactSymbols`, and `unread` names each document whose references or outline could not be read. A per-document refusal is recorded as a gap and the walk continues, so one unreadable file never discards reach already found. An impact report that stopped early without saying so would read as "nothing else is affected", which is the one answer this operation must never give by accident.
- **`maxImpactSymbols` is configuration, not a constant.** The useful ceiling depends on the repository, so it is a validated `Config` field changeable from cordis.yml.

## Alternatives considered

**Add a call-hierarchy operation to the seam.** Rejected: it needs a `prepareCallHierarchy` round trip plus capability negotiation, several servers do not implement it, and it answers a narrower question. A call graph misses imports and type-only uses, which are the sites a rename breaks.

**Report the reference list and let the model chain the queries.** Rejected: chaining is the operation. A model that has to expand nine references, then their callers, then theirs, spends a turn per hop and will stop early; the depth it should read is exactly the fact the tool must compute.

**Report every reference site, named or not.** Rejected: a site in no enclosing symbol — a top-level import, a file whose server returns no outline — has no name to continue from and no symbol to label it with. Reporting it as a bare coordinate would pad the answer with entries that cannot be acted on.

**Widen the walk by also following the module graph.** Deferred: the module graph belongs to another seam, and a caller that follows imports without type information over-reports. References plus outline already capture the sites a change breaks.

**Fail the whole walk when one query fails.** Rejected: partial reach is still evidence, and discarding it would make an unrelated server hiccup look like "no impact".

## Consequences

`dsh-tool-lsp` now registers two tools and one prompt section covering both; the section tells the model to reach for `impact` before changing a symbol that may be used widely. A deployment that mounts the package gets both tools, and a deployment that mounts neither provider gets the same structured `LSP_UNAVAILABLE` failure from either.

The walk costs one reference query per visited symbol plus one outline query per distinct document, the outline cached for the walk's duration. Both operations are already needed for navigation, so a server that can answer `lsp` can answer `impact`.

The `impact` schema and the regenerated tool and configuration catalogs are model-visible, so a new expected output is required for any recorded session that runs the tool; the shipped scenario compositions do not mount `dsh-tool-lsp`, so existing sidecars are unaffected by its schemas.

Tests pin the algorithm against a scripted graph — transitive order, single-visit identity, cycle termination, truncation, a refused reference query, an unreadable outline, a cursor in no named symbol, and a reference outside every symbol — plus the enclosure rule's half-open boundary, argument validation, rendering, and five cases driving the registered tool through the real seam with a stub provider.
