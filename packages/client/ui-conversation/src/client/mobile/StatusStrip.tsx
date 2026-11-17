import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { formatClock } from '@eddym06/traceagent-client-ui-primitives'
import css from './StatusStrip.module.css'

/** Props of {@link StatusStrip}. */
export interface StatusStripProps {
  /** `run` while a turn works, `wait` while it needs the user, `idle` hides the strip. */
  readonly state: 'run' | 'wait' | 'idle'
  /** Headline: what the agent is doing, or the approval it waits for. */
  readonly headline: string
  /** Secondary text without the clock, such as "Step 2 of 5"; empty for none. */
  readonly detail: string
  /** Fraction 0..1 of known progress, or undefined for an indeterminate sweep. */
  readonly progress: number | undefined
  /** Epoch milliseconds the turn started, or undefined when unknown. */
  readonly startedAt: number | undefined
  readonly stopLabel: string
  /** Stop the running turn; absent hides the button. */
  readonly onStop: (() => void) | undefined
}

/**
 * The phone's always-visible agent status: pulse, headline, clock and a Stop button while a turn runs.
 * @param props - state, copy, progress and the stop action.
 * @returns the strip, or null while idle.
 */
export function StatusStrip({ state, headline, detail, progress, startedAt, stopLabel, onStop }: StatusStripProps) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (state === 'idle' || startedAt === undefined) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [state, startedAt])
  if (state === 'idle') return null
  const clock = startedAt === undefined ? '' : formatClock(now - startedAt)
  const meta = [clock, detail].filter(part => part !== '').join(' · ')
  return (
    <section
      className={css.strip}
      data-status-strip
      data-state={state}
      role="status"
      style={progress === undefined ? undefined : { '--strip-progress': `${Math.round(progress * 100)}%` } as CSSProperties}
      data-determinate={progress !== undefined || undefined}
    >
      <i className={css.pulse} aria-hidden="true" />
      <div className={css.what}>
        <b className={css.headline}>{headline}</b>
        {meta !== '' && <span className={css.meta}>{meta}</span>}
      </div>
      {onStop !== undefined && state === 'run' && (
        <button type="button" className={css.stop} onClick={onStop}>
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>
          {stopLabel}
        </button>
      )}
    </section>
  )
}
