import type { ActivityItem } from './activity-groups.ts'

/**
 * What a closed Turn can honestly say about verification:
 * - `passed` / `failed`: the last finished check command succeeded / failed;
 * - `unverified`: the Turn changed files and no check command finished;
 * - `none`: nothing to say (the Turn changed no files and ran no check).
 */
export type VerificationState = 'passed' | 'failed' | 'unverified' | 'none'

/** Commands that check the work: test runners, type checkers, linters and builds. Matched on the command line only. */
const CHECK_COMMAND = new RegExp(
  '\\b(?:vitest|jest|pytest|mocha|playwright test|tsc|eslint|oxlint|ruff|mypy'
  + '|(?:npm|pnpm|yarn|bun)(?: run)? (?:t(?:est)?|lint|build|typecheck|check)'
  + '|(?:cargo|go|dotnet) (?:test|build|check|vet))\\b',
  'i',
)

/**
 * Whether an item is a finished command that checks the work.
 * @param item - one activity item.
 * @returns true for a command whose line is a test, type-check, lint or build and whose status is final.
 */
function isFinishedCheck(item: ActivityItem): boolean {
  return item.kind === 'command' && item.target !== undefined && CHECK_COMMAND.test(item.target)
    && (item.status === 'ok' || item.status === 'error')
}

/**
 * Summarize the verification a Turn performed. The result is inferred from the command line and the tool
 * status, not from an event of its own, so callers present it as an inference.
 * @param items - every item of the Turn, in order.
 * @returns the state, decided by the last finished check command.
 */
export function summarizeVerification(items: readonly ActivityItem[]): VerificationState {
  const last = items.findLast(isFinishedCheck)
  if (last !== undefined) return last.status === 'ok' ? 'passed' : 'failed'
  return items.some(item => item.kind === 'edit' || item.kind === 'create') ? 'unverified' : 'none'
}
