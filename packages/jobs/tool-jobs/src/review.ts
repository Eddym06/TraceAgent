/**
 * Review schedule for background jobs.
 *
 * A job the model started and then stopped thinking about is the classic silent
 * failure: it hangs, or finishes uselessly, and nothing ever brings it back. So
 * every running job gets a short list of review times (seconds since it
 * started). At each one, if the job is still running, its owner receives a one
 * line notice with the elapsed time and what to do next; when the job settles
 * before a time comes, nothing is sent.
 * @module @eddym06/traceagent-tool-jobs/review
 */

import type { Context } from '@eddym06/cordis'
import { createUserMessage } from '@eddym06/traceagent-llm'
import type { Agent } from '@eddym06/traceagent-agent'
import type { JobSnapshot } from '@eddym06/traceagent-jobs'

/** Default review times, in seconds since the job started. */
export const DEFAULT_REVIEW_SCHEDULE: readonly number[] = [120, 600, 1800, 3600]

const minutes = (seconds: number): string => (seconds < 90 ? `${String(Math.round(seconds))} s` : `${String(Math.round(seconds / 60))} min`)

/**
 * The notice text for one due review.
 * @param job - the still-running job.
 * @param elapsedSeconds - time since it started.
 * @param nextSeconds - seconds until the next review, when there is one.
 * @returns a single short paragraph.
 */
export function reviewNotice(job: JobSnapshot, elapsedSeconds: number, nextSeconds: number | undefined): string {
  return `Review: job ${String(job.id)} ("${job.label}") has been running for ${minutes(elapsedSeconds)}. `
    + 'Read what it printed with job_output (without waiting) and decide: keep it, or stop it with job_kill if it is stuck or no longer needed. '
    + (nextSeconds === undefined ? 'This was its last scheduled review.' : `Next review in ${minutes(nextSeconds)}.`)
}

/**
 * Arm the schedule for every running job an agent owns, as jobs appear.
 * @param ctx - plugin context carrying `ctx.jobs`.
 * @param schedule - review times in seconds since each job started; empty disables.
 * @param now - clock, replaceable in tests.
 * @param timers - timer functions, replaceable in tests.
 */
export function installReviewSchedule(
  ctx: Context,
  schedule: readonly number[],
  now: () => number = Date.now,
  timers: {
    set: (callback: () => void, ms: number) => unknown
    clear: (handle: unknown) => void
  } = {
    set: (callback, ms) => { const handle = setTimeout(callback, ms); handle.unref(); return handle },
    clear: (handle) => { clearTimeout(handle as NodeJS.Timeout) },
  },
): void {
  const times = [...schedule].filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b)
  if (times.length === 0) return
  const armed = new Map<string, unknown>()

  const arm = (job: JobSnapshot, owner: Agent, index: number): void => {
    const time = times[index]
    if (time === undefined) { armed.delete(String(job.id)); return }
    const nextTime = times[index + 1]
    const wait = Math.max(0, job.startedAt + time * 1000 - now())
    armed.set(String(job.id), timers.set(() => {
      const current = ctx.jobs.list(owner).find(entry => entry.id === job.id)
      if (current === undefined || current.status !== 'running') { armed.delete(String(job.id)); return }
      owner.inject(createUserMessage({
        content: [{ type: 'text', text: reviewNotice(current, time, nextTime != null ? nextTime - time : undefined) }],
        source: { kind: 'plugin', plugin: 'tool-jobs', form: 'notice', summary: `review of job ${String(job.id)} after ${minutes(time)}` },
      }))
      arm(job, owner, index + 1)
    }, wait))
  }

  const off = ctx.jobs.onJobsChanged((owner) => {
    if (owner === undefined) return
    for (const job of ctx.jobs.list(owner)) {
      if (job.status !== 'running' || job.service === true || job.ownerSession !== owner.id || armed.has(String(job.id))) continue
      // Skip times already in the past (a job adopted late), starting at the first still ahead.
      const first = Math.max(0, times.findIndex(time => job.startedAt + time * 1000 > now()))
      if (times.every(time => job.startedAt + time * 1000 <= now())) continue
      arm(job, owner, first)
    }
  })
  ctx.effect(() => () => {
    off()
    for (const handle of armed.values()) timers.clear(handle)
    armed.clear()
  }, 'tool-jobs: clear review timers')
}
