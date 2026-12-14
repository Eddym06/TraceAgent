---
description: "The auto web search provider: the model provider's own search, else a chosen external service, else DeepSeek."
kind: "package-reference"
---

# @eddym06/traceagent-web-search-providers

## Summary

Answers `web_search` with the search of the model provider the session is using (DeepSeek, OpenAI, Anthropic, Gemini, OpenRouter, Groq, xAI, Qwen), else with Brave, Exa or Perplexity, else with DeepSeek. The model always calls the same tool.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it beside the web service and pin `searchProvider: auto`. The `web-search` settings section has two fields, both shown in Settings → Plugins → Web search.

| Field | Default | Meaning |
|---|---|---|
| `engine` | `auto` | `auto`, or the one engine to use: `deepseek`, `openai`, `anthropic`, `google`, `openrouter`, `groq`, `xai`, `qwen`, `brave`, `exa`, `perplexity`, `local` |
| `external` | empty | With `auto`, the service used when the model provider cannot search: `brave`, `exa`, `perplexity`, or empty |

A model provider's search uses the key already configured for its models. Every key is sent only to the host of the service that issued it, and a route pointed at another host does not use the provider's own search.

**Runtime invariant:** No companion is published: each search reads settings, credentials and the session's model when it runs, and keeps no state.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through [tool-web](../tool-web/README.md), which renders the sources.

#### KV Cache effect

None on the session's requests. A model provider's search is a separate request billed by that provider.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Only the DeepSeek path has run against a live service** — the other requests and readers follow each service's documentation.
- **A key stored by signing in** rather than as an API key is not used.
- **Qwen search needs a DashScope key** for the international endpoint; a token-plan key is not expected to work there.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
