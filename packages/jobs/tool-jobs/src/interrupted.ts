/**
 * Notice for jobs an earlier process left running. The registry hands them over once when the
 * session's agent is created again.
 * @module @eddym06/traceagent-tool-jobs/interrupted
 */

import type { InterruptedJob } from '@eddym06/traceagent-jobs'

/** Jobs named in one notice; the rest are counted. */
const MAX_LISTED = 5

/** Characters of each job's last output shown in the notice. */
const TAIL_CHARS = 800

/** Whole minutes between two epoch-millisecond times, never below one. */
function minutes(from: number, to: number): number {
  return Math.max(1, Math.round((to - from) / 60_000))
}

/**
 * Word what happened to the jobs of the earlier process and what to do about it.
 * @param jobs - interrupted jobs, oldest first; at least one.
 * @returns text for the owning agent's inbox.
 */
export function interruptedNotice(jobs: readonly InterruptedJob[]): string {
  const listed = jobs.slice(0, MAX_LISTED).map((job) => {
    const ran = job.interruptedAt === undefined
      ? 'it ended abruptly: the application died or was shut down without stopping it, so nothing after its start was recorded'
      : `it was stopped when the application closed, after running ${String(minutes(job.startedAt, job.interruptedAt))} min`
    const role = job.service === true ? ' (a service)' : ''
    const tail = job.outputTail === undefined ? '' : `\n  Last output:\n${job.outputTail.slice(-TAIL_CHARS).replace(/^/gmu, '    ')}`
    return `- ${job.id}${role}: \`${job.label}\` — ${ran}.${tail}`
  })
  const more = jobs.length > MAX_LISTED ? `\n- and ${String(jobs.length - MAX_LISTED)} more` : ''
  return [
    'TraceAgent was closed or restarted while background jobs of this session were running. Their processes ended with it, and nothing they printed afterwards was recorded:',
    `${listed.join('\n')}${more}`,
    'Their ids are no longer valid and may be reused by new jobs. If you still need one, check what it already changed (files, services, partial results) before starting it again; a service has to be started again to run.',
  ].join('\n')
}
