# Agent Note: Web search by the model provider in use

Status: implemented

## Problem

Search was one configured service whatever model the person used, so someone paying OpenAI or OpenRouter could not search with that account, and there was no place to add an external search key.

## Decision

- One `auto` provider answers `web_search`: the session's model provider, else the chosen external service, else DeepSeek; the local engine stays the web service's fallback.
- Native search uses the key configured for the models, sent only to the provider's own host.
- The web service gains `searchWith`, so the provider delegates to DeepSeek and the local engine with their own settings and checks.
- A settings card chooses the engine and stores the Brave, Exa and Perplexity keys.

## Alternatives considered

- **A separate tool per provider.** Rejected: the model would choose among tools it cannot tell apart, and the schema tokens would grow with each provider.

## Consequences

- A provider's search is billed by that provider, on top of the session's requests.
- Only DeepSeek has run against a live service here.
