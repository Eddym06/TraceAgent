/** Configuration resolution for deterministic tool-result pruning. */

import { deepFreeze } from '@eddym06/traceagent-util-values'
import type { ResolvedConfig, ToolResultPruneConfig } from './types.ts'

/** Fixed marker substituted for every removed middle span. */
export const PRUNE_MARKER = '\n\n[... tool result middle pruned ...]\n\n'

/**
 * Marker that ends an older result of a superseded kind (a browser page view) after its head.
 * A later result of the same kind, kept whole, shows the current state.
 */
export const SUPERSEDED_MARKER = '\n\n[... older view collapsed; a later result shows the current state ...]\n\n'

/** Low-friction defaults for coding-agent tool output. */
export const DEFAULTS: ResolvedConfig = deepFreeze({
  thresholdChars: 8192,
  headChars: 4096,
  tailChars: 1024,
  supersededPrefixes: ['browser_'],
  keepRecentSuperseded: 2,
  supersededHeadChars: 400,
})

const CONFIG_KEYS: ReadonlySet<string> = new Set([
  'thresholdChars',
  'headChars',
  'tailChars',
  'supersededPrefixes',
  'keepRecentSuperseded',
  'supersededHeadChars',
])

/**
 * Count Unicode code points without splitting surrogate pairs.
 * @param text - text to measure.
 * @returns the Unicode code-point count.
 */
export function codePointLength(text: string): number {
  return Array.from(text).length
}

/**
 * Resolve and validate pruning budgets.
 * @param config - raw plugin configuration.
 * @returns a detached deeply immutable configuration.
 */
export function resolveConfig(config: ToolResultPruneConfig = {}): ResolvedConfig {
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEYS.has(key)) {
      throw new Error(
        `ToolResultPruneConfig: unknown key "${key}" `
        + '(allowed: thresholdChars, headChars, tailChars, supersededPrefixes, keepRecentSuperseded, supersededHeadChars)',
      )
    }
  }

  const resolved: ResolvedConfig = {
    thresholdChars: config.thresholdChars ?? DEFAULTS.thresholdChars,
    headChars: config.headChars ?? DEFAULTS.headChars,
    tailChars: config.tailChars ?? DEFAULTS.tailChars,
    supersededPrefixes: config.supersededPrefixes ?? DEFAULTS.supersededPrefixes,
    keepRecentSuperseded: config.keepRecentSuperseded ?? DEFAULTS.keepRecentSuperseded,
    supersededHeadChars: config.supersededHeadChars ?? DEFAULTS.supersededHeadChars,
  }
  assertPositiveInteger('thresholdChars', resolved.thresholdChars)
  assertNonNegativeInteger('headChars', resolved.headChars)
  assertNonNegativeInteger('tailChars', resolved.tailChars)
  assertNonNegativeInteger('keepRecentSuperseded', resolved.keepRecentSuperseded)
  assertNonNegativeInteger('supersededHeadChars', resolved.supersededHeadChars)
  for (const prefix of resolved.supersededPrefixes) {
    if (typeof prefix !== 'string' || prefix === '') {
      throw new Error('ToolResultPruneConfig: supersededPrefixes must hold non-empty strings')
    }
  }

  const emittedChars = resolved.headChars
    + codePointLength(PRUNE_MARKER)
    + resolved.tailChars
  if (emittedChars > resolved.thresholdChars) {
    throw new Error(
      `ToolResultPruneConfig: headChars + marker + tailChars (${emittedChars}) `
      + `must be at most thresholdChars (${resolved.thresholdChars})`,
    )
  }
  return deepFreeze(structuredClone(resolved))
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`ToolResultPruneConfig: ${name} (${value}) must be a positive integer`)
  }
}

function assertNonNegativeInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`ToolResultPruneConfig: ${name} (${value}) must be a non-negative integer`)
  }
}
