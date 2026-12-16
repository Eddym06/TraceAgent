# Agent Note: BenchLM as a fallback benchmark source

Status: implemented

## Problem

Many advertised models had no reasoning or code figure from Artificial Analysis, OpenRouter, or Design Arena.

## Decision

The benchmark service also caches the reasoning and coding category scores of BenchLM's published model file, which needs no key. A BenchLM score fills an axis only when no other source publishes it, carries its own source label, and is ranked within BenchLM's catalog. The inspector shows no difference between two figures of different sources. The owner states TraceAgent is not used commercially; `benchLmUrl` set to an empty string removes the source.

## Alternatives considered

**Prefer BenchLM over the other sources.** Rejected: it aggregates published results, many from model developers, so measured sources keep priority.

**Send a BenchLM API key.** Rejected: no keyed API is documented and the file is public.

## Consequences

Coverage of reasoning and code grows. The data is licensed CC BY-NC 4.0, so a commercial distribution must obtain a licence or disable the source.
