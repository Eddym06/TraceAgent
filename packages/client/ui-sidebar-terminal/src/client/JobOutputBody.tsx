/**
 * The task-output tab's body: what one background task has printed, live, with
 * a Stop button while it runs.
 *
 * The Host answers with everything the task printed without moving the read
 * cursor of the model, so watching a task never takes its output away from the
 * agent that is also collecting it. While the task is live the body asks again
 * every second; one last read after it settles shows the final lines.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { parseAnsiLines, StateDot, writeClipboard, type StateDotState } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './JobOutputBody.module.css'

/** One reading of a job, as the Host serves it. */
export interface JobReading {
  readonly job: {
    readonly id: string
    readonly kind: string
    readonly label: string
    readonly status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed'
    readonly detail?: string
    readonly startedAt: number
    readonly finishedAt?: number
  }
  readonly text: string
  readonly omitted: number
}

/** What the body asks of its plugin. */
export interface JobOutputBodyInjected {
  /** Read the job, or fail with a message. */
  readonly read: (sessionId: string, jobId: string) => Promise<JobReading | { readonly error: string }>
  /** Ask the job to stop; resolves to a failure message on error. */
  readonly stop: (sessionId: string, jobId: string) => Promise<string | undefined>
}

/** The body's composed props. */
export type JobOutputBodyProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & JobOutputBodyInjected
  & PropsLocale<'sidebarTerminal'>

/** Interval between readings while the task is live. */
const POLL_MS = 1_000

/** Whether the job is still running or on its way out. */
function isLive(status: JobReading['job']['status']): boolean {
  return status === 'running' || status === 'stopping'
}

/** The marker colour of one status. */
function dotState(status: JobReading['job']['status']): StateDotState {
  if (status === 'running') return 'ongoing'
  if (status === 'completed') return 'done'
  if (status === 'failed') return 'error'
  return 'warning'
}

/**
 * Render the task-output tab.
 * @param props - the tab, the plugin operations, and copy.
 * @returns the header, the output, and the states in between.
 */
export function JobOutputBody({ sessionId, useTabInfo, read, stop, t }: JobOutputBodyProps): ReactNode {
  const { tab } = useTabInfo()
  const params = tab.navigation.params as { readonly jobId?: string } | undefined
  const jobId = params?.jobId
  const [reading, setReading] = useState<JobReading | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | undefined>(undefined)
  const [follow, setFollow] = useState(true)
  const [copied, setCopied] = useState(false)
  const scroller = useRef<HTMLPreElement>(null)

  const refresh = useCallback(async (signal: AbortSignal): Promise<JobReading | undefined> => {
    if (jobId === undefined) return undefined
    const next = await read(sessionId, jobId)
    if (signal.aborted) return undefined
    if ('error' in next) {
      setError(next.error)
      return undefined
    }
    setError(undefined)
    setReading(next)
    return next
  }, [jobId, read, sessionId])

  useEffect(() => {
    setReading(undefined)
    setError(undefined)
    setStopping(false)
    setStopError(undefined)
    if (jobId === undefined) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      const next = await refresh(controller.signal)
      if (controller.signal.aborted || next === undefined || !isLive(next.job.status)) return
      timer = setTimeout(() => { void tick() }, POLL_MS)
    }
    void tick()
    return () => {
      controller.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [jobId, refresh, tab.navigation.revision])

  const lines = useMemo(() => parseAnsiLines(reading?.text ?? ''), [reading?.text])

  useEffect(() => {
    const element = scroller.current
    if (follow && element !== null) element.scrollTop = element.scrollHeight
  }, [lines, follow])

  if (jobId === undefined) return <p className={css.empty}>{t('job.none')}</p>
  if (error !== undefined && reading === undefined) return <p className={css.empty} role="alert">{t('job.unavailable', { message: error })}</p>
  if (reading === undefined) return <p className={css.empty} role="status">{t('job.loading')}</p>

  const { job } = reading
  const live = isLive(job.status)
  const onStop = (): void => {
    setStopping(true)
    setStopError(undefined)
    void stop(sessionId, job.id).then((failure) => {
      if (failure !== undefined) {
        setStopping(false)
        setStopError(failure)
      }
    })
  }
  const onCopy = (): void => {
    void writeClipboard(reading.text)
    setCopied(true)
    setTimeout(() => { setCopied(false) }, 1_500)
  }

  return (
    <div className={css.root} data-job-status={job.status}>
      <header className={css.header}>
        <StateDot state={dotState(job.status)} />
        <code className={css.command} title={job.label}>{job.label}</code>
        <span className={css.status}>{t(`job.status.${job.status}`)}{job.detail === undefined ? '' : ` · ${job.detail}`}</span>
        <span className={css.actions}>
          <button type="button" className={css.button} aria-pressed={follow} onClick={() => { setFollow(current => !current) }}>
            {t('job.follow')}
          </button>
          <button type="button" className={css.button} onClick={onCopy}>{copied ? t('job.copied') : t('job.copy')}</button>
          {live && (
            <button type="button" className={css.stop} disabled={stopping || job.status === 'stopping'} onClick={onStop}>
              {stopping || job.status === 'stopping' ? t('job.stopping') : t('job.stop')}
            </button>
          )}
        </span>
      </header>
      {stopError !== undefined && <p className={css.error} role="alert">{t('job.stopFailed', { message: stopError })}</p>}
      {reading.omitted > 0 && <p className={css.omitted}>{t('job.omitted', { count: reading.omitted })}</p>}
      <pre ref={scroller} className={css.output} aria-label={job.label}>
        {reading.text === ''
          ? <span className={css.dim}>{t('job.noOutput')}</span>
          : lines.map((line, row) => (
            <div key={row} className={css.line}>
              {line.length === 0 ? '\u200b' : line.map((span, index) => (
                span.style === undefined
                  ? span.text
                  : <span key={index} style={span.style}>{span.text}</span>
              ))}
            </div>
          ))}
      </pre>
    </div>
  )
}
