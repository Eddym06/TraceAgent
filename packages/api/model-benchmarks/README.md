---
description: "Cached third-party model benchmarks linked by name to every provider's models, for the TraceAgent model inspector."
kind: "package-reference"
---

# @eddym06/traceagent-api-model-benchmarks

English | [Español](README.es.md)

## Summary

The desktop model inspector shows five figures per model: reasoning, code, speed, economy, and context. This service reads them from Artificial Analysis, the public OpenRouter catalog, and BenchLM, keeps them in one local cache, and links them by name to the models of any configured provider, so a Qwen model served by another route shows Qwen's published figures. A model no source covers gets no figures.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the `modelBenchmarks` service in the host composition (the web-app bundle does) and call `ctx.remote.modelBenchmarks.lookup(models, refresh)`. The consumer is [`ui-model-selection`](../../client/ui-model-selection/README.md).

Set the credential `ARTIFICIAL_ANALYSIS_API_KEY` (environment, `.env`, or the key field in the inspector) to read Artificial Analysis. Without it the service still answers from OpenRouter, whose catalog needs no key and carries part of the reasoning and code figures.

| Axis | Source | Published unit |
|---|---|---|
| Reasoning | Artificial Analysis intelligence index, per reasoning level where listed | index points |
| Code | Design Arena `codecategories`, relayed by OpenRouter | Elo |
| Speed | Artificial Analysis output throughput | tokens per second |
| Economy | OpenRouter list price, else Artificial Analysis; three input tokens per output token | USD per million |
| Context | OpenRouter context length | tokens |

Where Reasoning or Code has no figure from the sources above, the BenchLM category score (0-100) fills it, marked with its source. BenchLM data is licensed CC BY-NC 4.0: it needs the credit "Data from BenchLM.ai", and commercial use needs a licence from BenchLM. Set `benchLmUrl` to an empty string to leave it out. BenchLM aggregates published results, many from model developers.

Config fields: `ttlHours` (24), `retryMinutes` (15), `timeoutMs`, `maxPages`, `maxModels`, `credential`, `artificialAnalysisUrl`, `openRouterUrl`, `benchLmUrl`, `cacheFile`, and `aliases`, which links a provider model id to a catalog display name when name matching cannot.

Artificial Analysis requires attribution and restricts redistribution: show the source wherever its figures appear, and do not ship the cache file.

<a id="understand-the-implementation"></a>
## Understand the implementation

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ModelBenchmarks`: Remote method, cache file, refresh policy, `Config` |
| [`src/sources.ts`](src/sources.ts) | Validated readers of the upstream catalogs |
| [`src/match.ts`](src/match.ts) | Name keys, reasoning-level parsing, linking |
| [`src/profiles.ts`](src/profiles.ts) | Axis scores and per-model profiles |
| [`src/remote.ts`](src/remote.ts) | Source-mode Remote contribution |
| — | No runtime invariant companion is published; every answer is derived at call time from the cached rows. |

The cache is `cache/model-benchmarks/catalog.json` under the TraceAgent home and holds every Artificial Analysis row verbatim. A lookup answers from it at once; a catalog older than `ttlHours` is read again in the background, and a failed read keeps the previous rows. One Artificial Analysis refresh costs one request per page.

Linking reduces each name to a sorted token key. It first requires every token, then ignores release dates and reports `undated`. A key shared by two creators stays unlinked unless the provider or model id names one. Axis scores are the share of the cached catalog a model equals or beats.

<a id="model-experience"></a>
## Model Experience

None, as the figures reach only the browser and nothing enters a model request.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Name linking can miss or pick a sibling release** — an `undated` link may join a different dated release; `aliases` corrects it.
- **Reference prices** — a provider other than OpenRouter may charge differently.
- **No code index from Artificial Analysis** — its free tier publishes none, so the code axis depends on Design Arena coverage.
- **No live per-provider throughput** — OpenRouter's recent throughput needs a key and one request per model and is not read.

<a id="dev-note"></a>
### Dev Note

**Runtime invariant:** No companion is published.
