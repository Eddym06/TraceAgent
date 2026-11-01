# Agent Note: A catalog route answers the endpoint the draft names

Status: implemented

## Problem

An installed pi-ai catalog is a snapshot of the models that existed when that package was published. Model discovery answered every catalog route from that snapshot and never called its endpoint, so a provider that published models afterwards could not be reached through the configuration surface: the route's card offered only the ids baked into the installed package, and the endpoint named in the form made no difference.

Measured on 2026-10-31 with `@earendil-works/pi-ai` 0.85.1: 366 OpenRouter ids in the snapshot against 452 ids advertised by `GET https://openrouter.ai/api/v1/models`. 144 of them — including the current Claude, GPT, Grok, and DeepSeek releases — were absent from the surface unless entered by hand.

## Decision

`discoverModels` asks the endpoint whenever the draft names one, including for a route the installed catalog describes.

- The listing decides which models exist. A model the installed catalog does not describe joins the candidates with what the endpoint disclosed: id, display name, context window, output cap.
- The catalog decides what a model both describe is. The installed entry's name, context window, and output cap replace the listing's, so the selection surface keeps the name the rest of the product shows and the capacities pi-ai requires.
- A request naming no `baseURL` answers from the installed catalog, with no network call. A protocol outside `LISTABLE_PROTOCOLS` answers the same way for a catalog route.
- An endpoint that lists no model leaves the catalog as the answer. An empty listing is not evidence the route serves nothing, and the installed entries keep answering requests.
- An endpoint that refuses, fails, or answers a non-listing reports that failure rather than presenting the snapshot as the current list.

`settings.yaml` remains the only authority over what a route serves: discovery returns candidates, and nothing it reads is stored.

## Consequences

The Models page offers models published after the installed pi-ai release without upgrading that package. The answer is as current as the endpoint, which is the only source that knows about models released after the package was published.

The cost is a request on a path that previously stayed offline. A catalog route whose profile stores a `baseURL`, or a draft that types one, needs that endpoint reachable and, where it requires authentication, keyed. A `baseURL` that names the listing route rather than the API root now reports the doubled path it produces — `https://openrouter.ai/api/v1/models/models` answering 404 — instead of returning the snapshot the endpoint was meant to refresh. A route with no stored `baseURL` keeps the keyless, offline answer.

Verification: [`discovery.spec.ts`](../../../../packages/llm/llm-pi-ai/tests/discovery.spec.ts) covers the catalog answer without an endpoint, the merged answer with one, an empty listing, an unreadable protocol, and a failing endpoint; `packages/llm/llm-pi-ai/src/discovery.ts` holds 100% statement, branch, function, and line coverage under `pnpm run test:coverage`.

## Alternatives considered

**Upgrade `@earendil-works/pi-ai` to a newer release.** It moves the snapshot date and nothing else: the same defect returns with the next provider release, and the jump from 0.85 to 1.x changes the `providers/all` surface and `Model` fields this adapter compiles against.

**Always ask the catalog's own `baseUrl`, whether or not the draft names one.** Every catalog route would then need a reachable, keyed endpoint for a list it already has, and OpenAI, Anthropic, and Bedrock routes would fail where the catalog answers today.

**Refresh catalogs in the background with a cache and a TTL.** It makes the model list external mutable state with an invalidation story and an offline path, the same objection the [draft-interrogation note](../architecture/2026-08-04-draft-provider-endpoint-interrogation.md) recorded against a dynamic runtime catalog. It also changes what a route serves without any user action.

**Keep the snapshot and add the hand-entered ids to the catalogue.** It requires the user to know every id they want, which is the work the discovery action exists to remove, and it repeats for every provider release.

**Union the catalog with the listing.** It preserves ids the endpoint no longer advertises. Those models are retired, and offering them invites a configuration that fails at the first request; the catalog still answers when no listing exists, which is the offline case that matters.
