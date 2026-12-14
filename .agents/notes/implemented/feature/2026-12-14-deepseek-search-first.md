# Agent Note: DeepSeek search first, the local engine behind it

Status: implemented

## Problem

Web search read public result pages with a local headless engine. Eight of twelve recorded searches failed with bot challenges or empty pages, and a live check returned results about unrelated subjects, which the model cannot tell from real ones.

## Decision

- The base composition selects DeepSeek's native search and names the local engine as `searchFallbackProvider`, a new field of the web service.
- The local engine drops results that mention no word of the query.
- The `DEEPSEEK_API_KEY` credential is sent only to DeepSeek's hosts or this machine. A stored endpoint of another service, unused until DeepSeek search was mounted, received the key in the first live run.

## Alternatives considered

- **Keeping the local engine first and DeepSeek behind it.** Rejected: the person asked for the DeepSeek API to be used whenever it is configured.
- **Disguising the local engine to pass bot challenges.** Rejected: the challenges are the sites refusing automated clients.

## Consequences

- With a key, every search costs a model turn.
- Without a key, each search logs one warning before the local engine answers.
- Relevance is judged by shared words, so a result that uses only synonyms is dropped.
