/**
 * The phone's Background chip: a pill with a spinner and the live count that opens a bottom sheet listing this
 * session's background jobs and running subagents with their elapsed time and a Stop button each.
 * It renders in the conversation's phone-only header seat, so the desktop presentation never mounts it.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { BottomSheet, formatClock } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { backgroundRows, type BackgroundRow } from './background.ts'
import { NS } from './locales.ts'
import css from './BackgroundChip.module.css'

/** What the chip asks of its plugin. */
export interface BackgroundChipInjected {
  /** Ask one background job of a session to stop. */
  readonly stopJob: (sessionId: SessionId, jobId: string) => void
  /** Cancel one running subagent session. */
  readonly stopSubagent: (subagentId: SessionId) => void
}

/** Full props of the phone header's Background chip. */
export type BackgroundChipProps =
  PropsRuntime<'conversation.session.header.mobile'> & BackgroundChipInjected & PropsLocale<typeof NS>

/**
 * Render the Background chip and its sheet.
 * @param props - runtime slot currency, the stop actions and the namespace translator.
 * @returns the chip.
 */
export function BackgroundChip({ sessionId, useSessions, stopJob, stopSubagent, t }: BackgroundChipProps): ReactNode {
  const list = useSessions(state => state)
  const firstSeen = useRef(new Map<string, number>())
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const rows = backgroundRows(sessionId, list, firstSeen.current, now)
  const live = rows.filter(row => row.live).length

  // The clock only runs while the sheet is open and something in it moves.
  useEffect(() => {
    if (!open || live === 0) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [open, live])

  const stop = (row: BackgroundRow): void => {
    if (row.kind === 'job') stopJob(sessionId, row.id)
    else stopSubagent(row.id as SessionId)
  }

  return (
    <>
      <button
        type="button"
        className={css.chip}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-background-chip
        data-live={live > 0 || undefined}
        onClick={() => { setNow(Date.now()); setOpen(true) }}
      >
        {live > 0 && <i className={css.spinner} aria-hidden="true" />}
        <span>{t('background.chip')}</span>
        <i className={css.count} data-count>{live}</i>
      </button>
      <BottomSheet open={open} onClose={() => { setOpen(false) }} title={t('background.title')} heading>
        <p className={css.hint}>{t('background.hint')}</p>
        {rows.length === 0 && <p className={css.none}>{t('background.none')}</p>}
        <ul className={css.list}>
          {rows.map(row => (
            <li key={`${row.kind}:${row.id}`} className={row.live ? css.job : `${css.job} ${css.jobDone}`} data-job-kind={row.kind} data-live={row.live || undefined}>
              {row.live ? <i className={css.spinner} aria-hidden="true" /> : <span className={css.check} aria-hidden="true">✓</span>}
              <div className={css.jobText}>
                <b className={css.jobLabel}>{row.label}</b>
                <span className={css.jobMeta}>
                  {row.kind === 'subagent' ? `${t('background.subagent')} · ` : ''}
                  {row.live ? '' : `${t('background.done')} · `}
                  {formatClock((row.live ? now : (row.finishedAt ?? row.startedAt)) - row.startedAt)}
                </span>
              </div>
              {row.live && (
                <button type="button" className={css.stop} onClick={() => { stop(row) }}>
                  {t('background.stop')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </BottomSheet>
    </>
  )
}
