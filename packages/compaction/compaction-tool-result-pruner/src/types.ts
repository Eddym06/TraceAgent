import type { ToolCallId } from '@eddym06/traceagent-llm'
import type { SessionSeq } from '@eddym06/traceagent-session/types'

/** Character-budget policy for deterministic tool-result pruning. */
export interface ToolResultPruneConfig {
  /** Prune when total text exceeds this many Unicode code points. Defaults to `8192`. */
  thresholdChars?: number
  /** Maximum leading Unicode code points retained. Defaults to `4096`. */
  headChars?: number
  /** Maximum trailing Unicode code points retained. Defaults to `1024`. */
  tailChars?: number
  /**
   * Tool-name prefixes whose results describe a state that a later result of the same kind replaces,
   * such as a browser page view. Defaults to `['browser_']`; an empty list turns the rule off.
   */
  supersededPrefixes?: string[]
  /** How many of the most recent such results stay whole. Defaults to `2`. */
  keepRecentSuperseded?: number
  /** Leading Unicode code points kept from an older such result; its images are dropped. Defaults to `400`. */
  supersededHeadChars?: number
}

/** Validated, detached, deeply immutable pruning configuration. */
export interface ResolvedConfig {
  readonly thresholdChars: number
  readonly headChars: number
  readonly tailChars: number
  readonly supersededPrefixes: readonly string[]
  readonly keepRecentSuperseded: number
  readonly supersededHeadChars: number
}

/** Cited source event and size accounting for one landed surface replacement. */
export interface PrunedEntry {
  /** Full-fidelity tool-result event shadowed by the replacement. */
  readonly originalSeq: SessionSeq
  /** Newly appended pruned tool-result event. */
  readonly replacementSeq: SessionSeq
  /** Tool call shared by the original and replacement. */
  readonly callId: ToolCallId
  /** Original text size in Unicode code points. */
  readonly charsBefore: number
  /** Replacement text size in Unicode code points. */
  readonly charsAfter: number
}

/** Aggregate outcome of one stable-surface pruning pass. */
export interface PruneResult {
  /** Replacements in the snapshotted surface order. */
  readonly pruned: readonly PrunedEntry[]
  /** Total Unicode code points removed across replacements. */
  readonly charsRemoved: number
}
