# Agent Note: Desktop model inspector and benchmark cache

Status: implemented

## Problem

The composer model seat listed names only. A user choosing among models of several providers had no published figure for reasoning, code, speed, price, or context.

## Decision

A new Host service, `@eddym06/traceagent-api-model-benchmarks`, owns two upstream catalogs (Artificial Analysis with an optional key, OpenRouter without one), keeps them in one cache file under the TraceAgent home, and answers a `modelBenchmarks.lookup` Remote call. It links by name, so any provider's model can receive the figures of the same published model. `ui-model-selection` renders a two-column inspector with a radar on windows at least 900px wide with a fine pointer; narrower and touch windows keep the compact menu until their own redesign.

An axis no source publishes is left out of the drawing and labelled as missing. Axis scores are catalog percentiles; the published value is shown beside them with its source.

## Alternatives considered

**Enrich `session.modelCatalog`.** Rejected: the catalog is advisory and shared by every selector, while benchmark reads have their own network, quota, and failure lifecycle.

**Commit or ship a benchmark snapshot.** Rejected: Artificial Analysis restricts redistribution, and a committed snapshot ages. Each installation reads with its own key.

**Fuzzy name matching.** Rejected: a wrong sibling's figures are worse than none. Matching drops only release dates, reports that it did, and configuration aliases cover the rest.

**LMArena as a source.** Rejected: no official data API was found and its terms prohibit automated access.

## Consequences

The inspector depends on upstream response fields validated at the wire; a changed field leaves the previous cache in use and reports the failure in the footer. Name linking misses some models. A refresh costs one Artificial Analysis request per page against a daily quota.
