import type { ActivityItem } from './activity-groups.ts'

/**
 * Coarse check category inferred from a verification command line.
 * Keeping latest outcome per category prevents an unrelated later pass (for
 * example `lint` succeeding after `typecheck` failed) from masking an error.
 */
export type VerificationCategory = 'test' | 'typecheck' | 'lint' | 'build'

/**
 * What a closed Turn can honestly say about verification:
 * - `'passed'`: every check category executed after the final file edit passed.
 * - `'failed'`: at least one check category executed after the final file edit failed.
 * - `'unverified'`: files changed (or earlier checks were invalidated by a later edit) without a post-edit check finishing.
 * - `'none'`: neither file changes nor check commands occurred.
 */
export type VerificationState = 'passed' | 'failed' | 'unverified' | 'none'

/** Rich inferred verification summary derived from command activity in a Turn. */
export interface VerificationResult {
  /** Aggregate verification verdict across post-edit check categories. */
  readonly state: VerificationState
  /** Provenance marker: inferred from shell command lines rather than an explicit tool event. */
  readonly source: 'inferred'
  /** Most recent settled pass (`true`) or failure (`false`) per post-edit check category. */
  readonly categories: Readonly<Partial<Record<VerificationCategory, boolean>>>
  /** Total settled check commands observed in the input list. */
  readonly commandCount: number
  /** True when at least one earlier check was invalidated by a subsequent file edit/create. */
  readonly invalidatedBySubsequentEdit: boolean
}

const LINT_PATTERN = /\b(eslint|biome|oxlint|ruff|prettier|stylelint|lint|vet)\b/i
const TYPECHECK_PATTERN = /\b(tsc|typecheck|mypy|pyright)\b/i
const BUILD_PATTERN = /\b(build|compile)\b/i
const TEST_PATTERN = /\b(vitest|jest|pytest|mocha|ava|ctest|test|playwright)\b/i

function classifyVerificationCommand(command: string): VerificationCategory | undefined {
  if (LINT_PATTERN.test(command)) return 'lint'
  if (TYPECHECK_PATTERN.test(command)) return 'typecheck'
  if (BUILD_PATTERN.test(command)) return 'build'
  if (TEST_PATTERN.test(command)) return 'test'
  return undefined
}

/**
 * Infer a Turn's verification status from its chronological activity items.
 * Edits invalidate earlier check results, and failures in any post-edit check
 * category stay visible even if another category later passes.
 * @param items - ordered activity items belonging to the Turn.
 * @returns structured inferred verification assessment with provenance metadata.
 */
export function assessVerification(items: readonly ActivityItem[]): VerificationResult {
  let hasChanges = false
  let commandCount = 0
  let invalidatedBySubsequentEdit = false
  let categoryResults: Partial<Record<VerificationCategory, boolean>> = {}

  for (const item of items) {
    if (item.kind === 'edit' || item.kind === 'create') {
      hasChanges = true
      if (Object.keys(categoryResults).length > 0) {
        invalidatedBySubsequentEdit = true
        categoryResults = {}
      }
      continue
    }
    if (item.kind !== 'command' || !item.target) continue
    if (item.status !== 'ok' && item.status !== 'error') continue
    const category = classifyVerificationCommand(item.target)
    if (category === undefined) continue
    commandCount += 1
    categoryResults[category] = item.status === 'ok'
    invalidatedBySubsequentEdit = false
  }

  const values = Object.values(categoryResults)
  let state: VerificationState
  if (values.length > 0) {
    state = values.some(passed => !passed) ? 'failed' : 'passed'
  } else {
    state = hasChanges ? 'unverified' : 'none'
  }

  return {
    state,
    source: 'inferred',
    categories: categoryResults,
    commandCount,
    invalidatedBySubsequentEdit,
  }
}

/**
 * Summarize the verification a Turn performed into its coarse verdict state.
 * @param items - ordered activity items belonging to the Turn.
 * @returns `'passed'`, `'failed'`, `'unverified'`, or `'none'`.
 */
export function summarizeVerification(items: readonly ActivityItem[]): VerificationState {
  return assessVerification(items).state
}
