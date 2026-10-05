# Agent Note: Provider request identity headers follow the renamed product

Status: implemented

## Problem

Three HTTP headers carry this product's identity to the DeepSeek API: the app-attribution `User-Agent` token, and the request identity pair `x-traceagent-user-id` and `x-traceagent-session-id`, plus the `x-traceagent-compact` marker on compaction calls. Until this change they were spelled with the product's former name.

Two Agent Notes own those decisions and both describe the headers as a wire contract: the [mandatory app-attribution decision](2026-06-21-mandatory-app-attribution-headers.md) chose the `User-Agent` token and argued it must stay stable, and the [user-identity decision](../feature/2026-08-11-deepseek-request-user-id-header.md) chose where the identity values come from and which boundary they may cross. Neither expected the product name to change, so neither says what a rename does to the spelling.

Renaming them is not mechanical. The headers leave the machine and arrive at a provider that may index them, so the spelling is part of what this product asks a third party to recognize, not a local label. Leaving them behind is equally defensible: a provider that already correlates requests under the old spelling would lose that correlation the moment the name changed.

## Decision

The headers are renamed with the product. `dsh-llm-deepseek` now sends `x-traceagent-user-id`, `x-traceagent-session-id`, and `x-traceagent-compact`. The `User-Agent` token becomes `traceagent/<version>`.

The rename follows the choice this fork already made once: the [product rename](../process/2026-09-17-renaming-the-product-to-traceagent.md) moved the same identity strings from the upstream spelling to the product name, including the app-attribution header `x-deepseek-harness-user-id` and the ACP wire identity. Keeping a stale spelling for one family of headers while every other identity string moved would leave the wire contract internally inconsistent, which is the state the rename exists to end.

Nothing else about the three decisions changes. The headers remain model-hidden HTTP metadata sent to the adapter's resolved `baseURL`. The user id still comes from `@eddym06/traceagent-anonymous-user-id` and still matches the OpenTelemetry Resource `user.id`; the session id is still sent only when `GenerateOptions.sessionId` is present; the compaction marker is still sent only for a `compaction`-purpose call. The values, their sources, their privacy boundary, and their absence from the request body, prompt, token count, KV-cache identity, and session log are unchanged.

The spelling itself is fixed, not configurable. A deployment cannot select a header name: the provider contract has one correct value per record, and a `Config` field would let a deployment silently break attribution and correlation for every request it sends. This is the same reasoning that keeps protocol constants out of configuration.

### What the rename costs

Any provider-side correlation keyed on the old spelling starts fresh. The cost is bounded because the old spelling was itself introduced by this fork's earlier rename rather than by an upstream release, so no external consumer has a long-lived expectation of it. A gateway configured to route on the old names must be updated.

## Alternatives considered

**Keep the old spelling so provider-side correlation never breaks.** Rejected because the spelling is product identity and the product was renamed. The headers sit beside a `User-Agent` token, a wheel name, an executable name, and an ACP wire name that all moved; leaving three headers on the old name would make the identity surface self-contradictory, and the contradiction is worse than a correlation reset that this fork's own rename already caused once.

**Rename the identity headers but keep `x-traceagent-compact`.** Rejected because the marker is the same family and the same recipient. A partial rename produces exactly the inconsistency the change exists to remove, and it would leave one header documenting a product name no longer in use.

**Send both spellings during a transition.** Rejected because it doubles the bytes of a stable per-request identifier on every call and asks the provider to reconcile two names for one fact. The two headers identify one user and one session; sending both would assert they are different things.

**Make the header names configurable so a deployment can pick.** Rejected for the reason above: the name is a provider contract, not a deployment-varying choice. A validated `Config` field would make it possible to break attribution without any error.

## Consequences

The wire identity now matches the product name everywhere it appears, so a provider, a proxy log, or a support transcript naming these headers names the current product.

The change is externally observable at the provider: a request sent by this build carries headers a previous build under the old name did not, and the same anonymous user and session are identified under a new key. Provider-side support that had correlated a user's requests under the old spelling must re-key that correlation. No local state is affected: the anonymous user id file, the session log format, the durable session identity, and the OpenTelemetry Resource `user.id` are all unchanged, so the same value now travels under a new header name.

A configured DeepSeek gateway receives the new names and is the only party that needs updating. The header values, the credential resolution that gates them, and the conditions that suppress the session and compaction headers are untouched.

`docs/deepseek-llm-api-wire-extensions.md` records the new names, and the mock-provider, session-identity, and compaction tests assert them.

## Testing

The mock provider asserts that an authorized request carries the current user id under the new header name, and the session-identity wire test asserts both identity headers and preserves the exact supplied session id. The compaction test pins the marker name.

These headers are model-hidden and are not transcript content, so the rename moves no recorded-session snapshot. The ACP and SDK snapshot failures on this host are pre-existing and unrelated: they come from tool-schemas sidecars that are symlinks in the index but plain text files in a Windows checkout, and from `bash` being absent so a recorded `bash` call replays as `UNKNOWN_TOOL`. Neither cause mentions a header.
