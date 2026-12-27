/** UI Workspace-owned projection of descendant counts from Session summaries. */

import type { SessionId } from '@eddym06/traceagent-session/types'

interface LineageEntry {
  readonly id: SessionId
  readonly parentId?: SessionId
  readonly origin?: 'subagent'
  readonly running: boolean
}

/** Descendant counts for one possible parent Session. */
export interface SubagentDescendantSummary {
  readonly count: number
  readonly runningCount: number
}

/* jscpd:ignore-start -- UI Subagent and UI Workspace independently project their own views. */
/**
 * Index uninterrupted subagent descendants under each ancestor.
 * @param summaries - Session summaries keyed by id.
 * @returns descendant totals keyed by possible parent id.
 */
export function indexSubagentDescendants(
  summaries: Readonly<Record<SessionId, LineageEntry>>,
): ReadonlyMap<SessionId, SubagentDescendantSummary> {
  const indexed = new Map<SessionId, { count: number; runningCount: number }>()
  for (const descendant of Object.values(summaries)) {
    if (descendant.origin !== 'subagent') continue
    const seen = new Set<SessionId>()
    let current: LineageEntry | undefined = descendant
    while (current?.origin === 'subagent' && current.parentId !== undefined && !seen.has(current.id)) {
      seen.add(current.id)
      const aggregate = indexed.get(current.parentId)
      if (aggregate === undefined) {
        indexed.set(current.parentId, { count: 1, runningCount: descendant.running ? 1 : 0 })
      } else {
        aggregate.count += 1
        if (descendant.running) aggregate.runningCount += 1
      }
      current = summaries[current.parentId]
    }
  }
  return indexed
}
/* jscpd:ignore-end */

/**
 * Show a subagent's waiting question on every conversation above it, because
 * the subagent itself has no row. A conversation's own question wins.
 * @param pending - waiting questions by Session.
 * @param summaries - Session summaries keyed by id.
 * @returns the questions by the Session whose row shows them.
 */
export function raiseSubagentQuestions<T>(
  pending: ReadonlyMap<SessionId, T>,
  summaries: Readonly<Record<SessionId, LineageEntry>>,
): ReadonlyMap<SessionId, T> {
  const raised = new Map(pending)
  for (const [owner, question] of pending) {
    const seen = new Set<SessionId>()
    let current: LineageEntry | undefined = summaries[owner]
    while (current?.origin === 'subagent' && current.parentId !== undefined && !seen.has(current.id)) {
      seen.add(current.id)
      if (!raised.has(current.parentId)) raised.set(current.parentId, question)
      current = summaries[current.parentId]
    }
  }
  return raised
}
