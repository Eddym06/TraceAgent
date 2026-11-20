# Agent Note: Estimate Turn USD cost from user-configured modelPricing

Status: implemented

## Problem

`TurnUsagePanel` reported token buckets (uncached input, cache read, cache write, output, and routes) with no USD cost estimate, while the repository carries no authoritative external price source and must not hardcode provider rates inside plugins.

## Decision

`packages/client/ui-chat/src/chat-settings.ts` adds `modelPricing: Record<string, ModelPrice>` (defaulting to `{}`) to `ChatSettingsSchema`, keyed by `provider/model` (with bare `model` fallback) and validated for non-negative `inputPerMTok`, `outputPerMTok`, and optional `cacheReadPerMTok`/`cacheWritePerMTok`. `ModelPricingPolicy` (`model-pricing.ts`) mirrors the `ui-chat` settings scope into a reactive store, bound via `bindModelPricing` (`pricing-store.ts`) as a `ctx.effect` in `apply.ts` so disposal clears the table. `estimateTurnCostUsd` (`cost.ts`) computes USD only when `usage.routes` contains exactly one route present in `modelPricing`, falling back omitted cache prices to `inputPerMTok` and not double-counting reasoning tokens already inside `outputTokens`. `TurnUsagePanel.tsx` displays the localized `Cost (estimate)` row whenever `estimateTurnCostUsd` returns a value.

## Alternatives considered

**Hardcode default provider prices in `ui-chat`.** Rejected: deployment-varying pricing violates the no-hardcoded-tunables rule and goes stale independently of client releases.

**Split multi-route Turn totals across routes.** Rejected: `TurnTokenUsage` does not attribute token counts per route, so dividing totals across multiple routes would fabricate numbers.

## Consequences

Multi-route Turns and unpriced models omit the cost row rather than guessing, and deployments with an empty `modelPricing` map keep the existing UI unchanged.
