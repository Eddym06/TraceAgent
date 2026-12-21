/**
 * The Background Tasks block of the header's Overview menu.
 *
 * It lists this session's `ctx.jobs` records, live ones first, each with a
 * status glyph, its one-line label, and a ticking duration. A row opens the
 * task-output tab in the right Sidebar, which shows what the task prints and can
 * stop it: the list shows what the agent started without leaving the conversation. It renders
 * nothing until the session has at least one job, so an ordinary conversation
 * never grows a heading for a capability it is not using.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { SessionJob as JobView } from '@eddym06/traceagent-api-session-controller/types'
import {
  IconChevronDownOutline14, IconCloseOutline16, IconListPenOutline16, IconTerminalOutline16, StateDot, type StateDotState,
} from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import { NS } from './locales.ts'
import css from './TasksSection.module.css'

/** What the block asks of its plugin. */
export interface TasksSectionInjected {
  /** Open one job's output in the right Sidebar, in the session the menu belongs to. */
  readonly openOutput: (sessionId: SessionId, jobId: string) => void
}

/** Full props of the Overview menu's background-task block. */
export type TasksSectionProps =
  PropsRuntime<'sidebar.right.overview.tasks'> & TasksSectionInjected & PropsLocale<typeof NS>

/** Stable empty list so a session with no jobs keeps one array identity. */
const NO_TASKS: readonly JobView[] = []

/** A job the registry still holds open, and whose duration therefore ticks. */
function isLive(job: JobView): boolean {
  return job.status === 'running' || job.status === 'stopping'
}

const SERVER_LABEL_PATTERN = new RegExp(
  '\\b(server|serve|uvicorn|gunicorn|flask|django|vite|next|nuxt|webpack'
  + '|esbuild|nodemon|http\\.server|dev\\b|localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|:\\d{2,5})\\b',
  'i',
)

/** Whether a background job represents a long-running server (Python, Node, dev server, etc.). */
function isServerJob(job: JobView): boolean {
  return job.kind === 'service' || SERVER_LABEL_PATTERN.test(job.label)
}

/** Closed-union exhaustiveness fence for the wire status set. */
/* v8 ignore next 3 -- closed-union backstop; only reached if a status is forged */
function assertNever(value: never): never {
  throw new Error(`unhandled job status: ${JSON.stringify(value)}`)
}

/**
 * Status marker semantics. `stopping` and `killed` share the attention color:
 * both mean the work ended (or is ending) on request rather than on its own.
 */
function dotState(status: JobView['status']): StateDotState {
  switch (status) {
    case 'running': return 'ongoing'
    case 'stopping': return 'warning'
    case 'completed': return 'done'
    case 'killed': return 'warning'
    case 'failed': return 'error'
    /* v8 ignore next -- closed wire status union */
    default: return assertNever(status)
  }
}

/** Human status word for the row and its accessible name. */
function statusLabel(status: JobView['status'], t: TranslateNS<typeof NS>): string {
  switch (status) {
    case 'running': return t('status.running')
    case 'stopping': return t('status.stopping')
    case 'completed': return t('status.completed')
    case 'killed': return t('status.killed')
    case 'failed': return t('status.failed')
    /* v8 ignore next -- closed wire status union */
    default: return assertNever(status)
  }
}

/**
 * Elapsed time in at most two adjacent units. A background job that outlives
 * an hour is already exceptional, so hours is the widest unit — beyond that the
 * figure stays in hours rather than growing a day/month vocabulary no producer
 * currently reaches.
 */
function formatDuration(elapsedMs: number, t: TranslateNS<typeof NS>): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1_000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3_600)
  if (hours > 0) return t('duration.hours', { hours, minutes })
  if (minutes > 0) return t('duration.minutes', { minutes, seconds })
  return t('duration.seconds', { seconds })
}

/**
 * Live rows first in start order, then settled rows newest-first. Two jobs
 * that settled in the same millisecond fall back to start order, so the sort
 * never depends on the host's map iteration.
 */
function ordered(jobs: readonly JobView[]): JobView[] {
  return [...jobs].sort((left, right) => {
    const liveLeft = isLive(left)
    if (liveLeft !== isLive(right)) return liveLeft ? -1 : 1
    if (liveLeft) return left.startedAt - right.startedAt
    const finished = (right.finishedAt ?? right.startedAt) - (left.finishedAt ?? left.startedAt)
    return finished !== 0 ? finished : left.startedAt - right.startedAt
  })
}

/** The glyph a row leads with: the running ring, a terminal mark, or the stop mark for a job that ended on request or broke. */
function Glyph({ job }: { job: JobView }): ReactNode {
  if (isLive(job)) return <StateDot state={dotState(job.status)} className={css.glyph} />
  if (job.status === 'completed') return <IconTerminalOutline16 className={css.glyph} />
  return <IconCloseOutline16 className={`${css.glyph} ${css.glyphStopped}`} data-job-stopped={job.status} />
}

/**
 * Render the Background Tasks block.
 * @param props - runtime slot currency plus the namespace translator.
 * @returns the heading and rows, or null when the session has no jobs.
 */
export function TasksSection({ sessionId, useSessions, dismiss, openOutput, t }: TasksSectionProps): ReactNode {
  const jobs = useSessions(state => state.jobsBySession[sessionId]) ?? NO_TASKS
  const [now, setNow] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const [serversOpen, setServersOpen] = useState(false)

  const serverRows = useMemo(() => ordered(jobs.filter(isServerJob)), [jobs])
  const taskRows = useMemo(() => ordered(jobs.filter(job => !isServerJob(job))), [jobs])
  const liveServers = useMemo(() => serverRows.filter(isLive).length, [serverRows])
  const liveTasks = useMemo(() => taskRows.filter(isLive).length, [taskRows])

  // The clock only runs while an open list is showing something that moves.
  const tick = (serversOpen && liveServers > 0) || (open && liveTasks > 0)
  useEffect(() => {
    if (!tick) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [tick])

  const renderJobList = (list: readonly JobView[]): ReactNode => (
    <ul className={css.list} aria-label={t('list.aria')}>
      {list.map((job) => {
        const live = isLive(job)
        const elapsed = live ? now - job.startedAt : (job.finishedAt ?? job.startedAt) - job.startedAt
        const duration = formatDuration(elapsed, t)
        return (
          <li key={job.id} className={live ? css.row : `${css.row} ${css.rowSettled}`} data-job-status={job.status}>
            <button
              type="button"
              className={css.rowButton}
              onClick={() => { openOutput(sessionId, job.id); dismiss() }}
            >
              <Glyph job={job} />
              <span className={css.label} title={job.label}>{job.label}</span>
              <span className={css.srOnly}>{statusLabel(job.status, t)}</span>
              <span className={css.duration} title={t(live ? 'duration.title.live' : 'duration.title.done', { duration })}>
                {duration}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )

  return (
    <>
      <section className={css.section} data-overview-section="servers">
        <button
          type="button"
          role="menuitem"
          data-overview-row
          data-overview-row-id="servers"
          aria-expanded={serversOpen}
          onClick={() => { setNow(Date.now()); setServersOpen(current => !current) }}
        >
          <IconTerminalOutline16 />
          <span className={css.rowTitle}>{t('servers.heading')}</span>
          {liveServers > 0 && <StateDot state="ongoing" className={css.liveDot} />}
          <span className={css.count} title={t(liveServers === 1 ? 'count.live.one' : 'count.live.other', { count: liveServers })}>
            {serverRows.length}
          </span>
          <IconChevronDownOutline14 className={serversOpen ? css.chevronOpen : css.chevron} />
        </button>
        {serversOpen && serverRows.length === 0 && <p className={css.none}>{t('servers.none')}</p>}
        {serversOpen && serverRows.length > 0 && renderJobList(serverRows)}
      </section>
      <section className={css.section} data-overview-section="tasks">
        <button
          type="button"
          role="menuitem"
          data-overview-row
          data-overview-row-id="tasks"
          aria-expanded={open}
          onClick={() => { setNow(Date.now()); setOpen(current => !current) }}
        >
          <IconListPenOutline16 />
          <span className={css.rowTitle}>{t('tasks.heading')}</span>
          {liveTasks > 0 && <StateDot state="ongoing" className={css.liveDot} />}
          <span className={css.count} title={t(liveTasks === 1 ? 'count.live.one' : 'count.live.other', { count: liveTasks })}>
            {taskRows.length}
          </span>
          <IconChevronDownOutline14 className={open ? css.chevronOpen : css.chevron} />
        </button>
        {open && taskRows.length === 0 && <p className={css.none}>{t('tasks.none')}</p>}
        {open && taskRows.length > 0 && renderJobList(taskRows)}
      </section>
    </>
  )
}
