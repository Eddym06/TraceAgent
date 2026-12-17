/**
 * The per-turn limits dialog the mode menu opens from its Turn limit row.
 *
 * It edits the same `/limits` command the old access menu used: minutes,
 * steps, and USD caps per turn, plus the warning threshold. Validation runs
 * here so a bad number never reaches the host.
 */

import { useEffect, useState } from 'react'
import { Button, Modal } from '@eddym06/traceagent-client-ui-primitives'
import type { AgentPresetSettingsKey } from './locales.ts'
import css from './ModeSelect.module.css'

/** The limits the session runs with, as the permissions projection reports them. */
export interface TurnLimits {
  readonly minutes?: number
  readonly steps?: number
  readonly usd?: number
  /** Fraction of a limit (0.5 to 0.95) at which the session warns. */
  readonly warnAt: number
}

/** The locale reader the mode menu passes down. */
export type LimitsTranslate = (key: AgentPresetSettingsKey, params?: Record<string, string | number>) => string

/**
 * One-line summary of the active limits for the menu row.
 * @param limits - the active limits, or undefined when none are set.
 * @param t - the locale reader.
 * @returns the short text, or the "off" text without limits.
 */
export function formatLimits(limits: TurnLimits | undefined, t: LimitsTranslate): string {
  if (limits === undefined) return t('limitsNone')
  const parts: string[] = []
  if (limits.minutes !== undefined) parts.push(t('limitsMinutesShort', { n: limits.minutes }))
  if (limits.steps !== undefined) parts.push(t('limitsStepsShort', { n: limits.steps }))
  if (limits.usd !== undefined) parts.push(t('limitsUsdShort', { n: limits.usd.toFixed(2) }))
  return parts.length > 0 ? parts.join(' · ') : t('limitsNone')
}

/**
 * Turn the drafts into the `/limits` arguments, or the error to show.
 * @param drafts - the four field texts.
 * @returns the command arguments, or the locale key of the first problem.
 */
export function limitsArgs(drafts: {
  minutes: string
  steps: string
  usd: string
  warn: string
}): { ok: true; args: string } | { ok: false; error: AgentPresetSettingsKey } {
  const parts: string[] = []
  const minutes = drafts.minutes.trim()
  if (minutes !== '') {
    const n = Number(minutes)
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'limitsErrorMinutes' }
    parts.push(`minutes=${n}`)
  }
  const steps = drafts.steps.trim()
  if (steps !== '') {
    const n = Number(steps)
    if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'limitsErrorSteps' }
    parts.push(`steps=${n}`)
  }
  const usd = drafts.usd.trim()
  if (usd !== '') {
    const n = Number(usd)
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'limitsErrorUsd' }
    parts.push(`usd=${n}`)
  }
  if (parts.length === 0) return { ok: false, error: 'limitsErrorEmpty' }
  const warn = drafts.warn.trim()
  if (warn !== '') {
    const w = Number(warn)
    if (!Number.isFinite(w) || w < 50 || w > 95) return { ok: false, error: 'limitsErrorWarnAt' }
    parts.push(`warn=${Math.round(w)}`)
  }
  return { ok: true, args: parts.join(' ') }
}

/** Props of {@link TurnLimitsModal}. */
export interface TurnLimitsModalProps {
  open: boolean
  /** The limits active when the dialog opened. */
  limits: TurnLimits | undefined
  t: LimitsTranslate
  onClose: () => void
  /** Run one `/limits` line; the dialog closes before it settles. */
  onSubmit: (line: string) => void
}

/**
 * Render the per-turn limits dialog.
 * @param props - the dialog props.
 * @returns the modal.
 */
export function TurnLimitsModal({ open, limits, t, onClose, onSubmit }: TurnLimitsModalProps) {
  const [minutes, setMinutes] = useState('')
  const [steps, setSteps] = useState('')
  const [usd, setUsd] = useState('')
  const [warn, setWarn] = useState('80')
  const [error, setError] = useState<AgentPresetSettingsKey | null>(null)

  // Each opening starts from the limits the session has now.
  useEffect(() => {
    if (!open) return
    setMinutes(limits?.minutes === undefined ? '' : String(limits.minutes))
    setSteps(limits?.steps === undefined ? '' : String(limits.steps))
    setUsd(limits?.usd === undefined ? '' : String(limits.usd))
    setWarn(limits === undefined ? '80' : String(Math.round(limits.warnAt * 100)))
    setError(null)
  }, [open, limits])

  const apply = (): void => {
    const result = limitsArgs({ minutes, steps, usd, warn })
    if (!result.ok) { setError(result.error); return }
    onClose()
    onSubmit(`/limits ${result.args}`)
  }
  const clear = (): void => {
    onClose()
    onSubmit('/limits clear')
  }

  const field = (label: string, value: string, set: (next: string) => void, inputMode: 'numeric' | 'decimal') => (
    <label className={css.limitField}>
      <span>{label}</span>
      <input
        className={css.limitInput}
        inputMode={inputMode}
        value={value}
        onChange={(event) => { set(event.target.value) }}
      />
    </label>
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('limitsTitle')}
      description={t('limitsDescription')}
      closeLabel={t('limitsClose')}
      footer={(
        <>
          {limits !== undefined && <Button variant="outline" onClick={clear}>{t('limitsClear')}</Button>}
          <Button variant="outline" onClick={onClose}>{t('limitsCancel')}</Button>
          <Button variant="primary" onClick={apply}>{t('limitsApply')}</Button>
        </>
      )}
    >
      <div className={css.limitGrid}>
        {field(t('limitsMinutes'), minutes, setMinutes, 'decimal')}
        {field(t('limitsSteps'), steps, setSteps, 'numeric')}
        {field(t('limitsUsd'), usd, setUsd, 'decimal')}
        {field(t('limitsWarnAt'), warn, setWarn, 'numeric')}
      </div>
      {error !== null && <p className={css.saveError} role="alert">{t(error)}</p>}
    </Modal>
  )
}
