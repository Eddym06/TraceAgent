import { describe, expect, it } from 'vitest'
import type { ModelPrice } from '../src/chat-settings.ts'
import { estimateTurnCostUsd, formatUsd } from '../src/client/chat/cost.ts'
import type { TurnTokenUsage } from '../src/client/contract/chat-nodes.ts'

const PRICES: Record<string, ModelPrice> = {
  'deepseek/flash': { inputPerMTok: 0.27, outputPerMTok: 1.1, cacheReadPerMTok: 0.07 },
  plain: { inputPerMTok: 2, outputPerMTok: 8 },
}

function usage(overrides: Partial<TurnTokenUsage>): TurnTokenUsage {
  return {
    uncachedInputTokens: 1_000_000, outputTokens: 500_000, totalTokens: 1_500_000,
    routes: [{ provider: 'deepseek', model: 'flash' }], ...overrides,
  }
}

describe('estimateTurnCostUsd', () => {
  it('prices uncached input, cached input and output per million tokens', () => {
    expect(estimateTurnCostUsd(usage({ cacheReadTokens: 2_000_000 }), PRICES)).toBeCloseTo(0.27 + 0.14 + 0.55, 10)
  })

  it('falls back to the input price for cache buckets with no price of their own', () => {
    const plain = usage({ routes: [{ provider: 'x', model: 'plain' }], cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 })
    expect(estimateTurnCostUsd(plain, PRICES)).toBeCloseTo(2 + 2 + 2 + 4, 10)
  })

  it('returns nothing when the route is unknown, mixed or unattributed', () => {
    expect(estimateTurnCostUsd(usage({ routes: [{ provider: 'a', model: 'other' }] }), PRICES)).toBeUndefined()
    expect(estimateTurnCostUsd(usage({
      routes: [{ provider: 'deepseek', model: 'flash' }, { provider: 'x', model: 'plain' }],
    }), PRICES)).toBeUndefined()
    const { routes: _routes, ...unattributed } = usage({})
    expect(estimateTurnCostUsd(unattributed, PRICES)).toBeUndefined()
    expect(estimateTurnCostUsd(usage({}), {})).toBeUndefined()
  })
})

describe('formatUsd', () => {
  it('keeps four decimals below one cent and two otherwise', () => {
    expect(formatUsd(0.00421)).toBe('0.0042')
    expect(formatUsd(1.374)).toBe('1.37')
  })
})
