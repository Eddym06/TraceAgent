import type { ModelPrice } from '../../chat-settings.ts'
import type { TurnTokenUsage } from '../contract/chat-nodes.ts'

/**
 * Estimate the price of one completed Turn from its exact token buckets.
 *
 * The estimate is `undefined` unless the Turn used exactly one provider/model route and the price table lists it:
 * tokens are not attributed per route, so a mixed Turn cannot be split honestly. Cached input is priced at
 * `cacheReadPerMTok` and cache writes at `cacheWritePerMTok`; either bucket falls back to the plain input price
 * when its own price is absent. Reasoning tokens are part of the output bucket and are not added again.
 * @param usage - the Turn's token accounting.
 * @param pricing - USD per million tokens, keyed `provider/model` (a bare `model` key is also accepted).
 * @returns the estimated cost in USD, or undefined when it cannot be computed.
 */
export function estimateTurnCostUsd(
  usage: TurnTokenUsage,
  pricing: Readonly<Record<string, ModelPrice>>,
): number | undefined {
  const route = usage.routes?.length === 1 ? usage.routes[0] : undefined
  if (route === undefined) return undefined
  const price = pricing[`${route.provider}/${route.model}`] ?? pricing[route.model]
  if (price === undefined) return undefined
  const cacheRead = usage.cacheReadTokens ?? 0
  const cacheWrite = usage.cacheWriteTokens ?? 0
  const micros = usage.uncachedInputTokens * price.inputPerMTok
    + cacheRead * (price.cacheReadPerMTok ?? price.inputPerMTok)
    + cacheWrite * (price.cacheWritePerMTok ?? price.inputPerMTok)
    + usage.outputTokens * price.outputPerMTok
  return micros / 1_000_000
}

/**
 * Format a USD estimate without rounding small amounts to zero.
 * @param usd - the amount in dollars.
 * @returns four decimals below one cent, two decimals otherwise, e.g. `0.0042` or `1.37`.
 */
export function formatUsd(usd: number): string {
  return usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)
}
