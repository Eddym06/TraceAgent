/** Background work of one session as the phone's Background sheet lists it: jobs plus running subagents. */

import type { SessionJob } from '@eddym06/traceagent-api-session-controller/types'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { SessionId } from '@eddym06/traceagent-session/types'

/** One row of the Background sheet. */
export interface BackgroundRow {
  /** Job id or subagent session id; unique within one list. */
  readonly id: string
  /** `job` rows stop through the job registry, `subagent` rows through the child's own cancel. */
  readonly kind: 'job' | 'subagent'
  readonly label: string
  /** Epoch milliseconds the work started (first observation for a subagent). */
  readonly startedAt: number
  /** Epoch milliseconds the work settled, absent while live. */
  readonly finishedAt?: number
  readonly live: boolean
}

/**
 * Whether a job still holds its registry slot, so its clock runs and Stop applies.
 * @param job - the wire job.
 * @returns true for `running` and `stopping`.
 */
export function isLiveJob(job: SessionJob): boolean {
  return job.status === 'running' || job.status === 'stopping'
}

/**
 * Merge a session's jobs and its running subagents into sheet rows: live work first in start order,
 * then settled jobs newest first.
 * @param sessionId - the session whose background work is listed.
 * @param list - the session list mirror (jobs and subagent rows).
 * @param firstSeen - first-observation times for subagents, which carry no start time of their own; filled in place.
 * @param now - the current epoch milliseconds, used to stamp newly observed subagents.
 * @returns the ordered rows.
 */
export function backgroundRows(
  sessionId: SessionId,
  list: Pick<SessionListState, 'byId' | 'jobsBySession' | 'ids'>,
  firstSeen: Map<string, number>,
  now: number,
): BackgroundRow[] {
  const jobs: BackgroundRow[] = (list.jobsBySession[sessionId] ?? []).map(job => ({
    id: job.id,
    kind: 'job',
    label: job.label,
    startedAt: job.startedAt,
    ...job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt },
    live: isLiveJob(job),
  }))
  const subagents: BackgroundRow[] = []
  for (const id of Object.keys(list.byId) as SessionId[]) {
    const summary = list.byId[id]
    if (summary?.origin !== 'subagent' || summary.parentId !== sessionId || !summary.running) continue
    if (!firstSeen.has(id)) firstSeen.set(id, now)
    subagents.push({ id, kind: 'subagent', label: summary.displayTitle, startedAt: firstSeen.get(id) ?? now, live: true })
  }
  const live = [...jobs.filter(row => row.live), ...subagents].sort((a, b) => a.startedAt - b.startedAt)
  const settled = jobs.filter(row => !row.live)
    .sort((a, b) => (b.finishedAt ?? b.startedAt) - (a.finishedAt ?? a.startedAt))
  return [...live, ...settled]
}
