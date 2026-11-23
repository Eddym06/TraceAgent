import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { ChatKey } from '../locale.ts'
import { formatUsd } from './cost.ts'
import type { OtherSessionsDigest, SessionDigest } from './session-digest.ts'
import css from './SessionDigestCard.module.css'

interface SessionDigestCardProps {
  readonly digest: SessionDigest
  readonly otherSessions?: OtherSessionsDigest | undefined
  readonly onJumpToTurn?: (turn: number) => void
  readonly onOpenSession?: ((sessionId: SessionId) => void) | undefined
  readonly onDismiss: () => void
  readonly t: ChatViewSlotProps['t']
}

const VERIFICATION_KEYS: Record<Exclude<SessionDigest['verification'], 'none'>, ChatKey> = {
  passed: 'activity.verification.passed',
  failed: 'activity.verification.failed',
  unverified: 'activity.verification.unverified',
}

/**
 * Calm per-Session away digest card: summarizes finished Turns, edited files and line deltas,
 * inferred verification state, failures, and estimated USD cost when `modelPricing` covers the Turns.
 * @param props - computed digest, optional turn jumper, dismiss callback, and locale seat.
 * @returns a polite status card.
 */
export function SessionDigestCard({
  digest, otherSessions, onJumpToTurn, onOpenSession, onDismiss, t,
}: SessionDigestCardProps) {
  const turnKey = digest.finishedTurns.length === 1 ? 'digest.turns.one' : 'digest.turns.other'
  const filesKey = digest.filesChanged === 1 ? 'digest.files.one' : 'digest.files.other'
  const failuresKey = digest.failures === 1 ? 'digest.failures.one' : 'digest.failures.other'
  const separator = t('message.turnProcess.separator')

  const metrics: { readonly key: string; readonly label: string; readonly tone?: 'error' | 'warn' }[] = []
  if (digest.filesChanged > 0) {
    metrics.push({
      key: 'files',
      label: t(filesKey, {
        count: digest.filesChanged,
        added: digest.linesAdded,
        removed: digest.linesRemoved,
      }),
    })
  }
  if (digest.verification !== 'none') {
    const verificationLabel = digest.verification === 'passed' || digest.verification === 'failed'
      ? `${t(VERIFICATION_KEYS[digest.verification])} (${t('activity.verification.inferred')})`
      : t(VERIFICATION_KEYS[digest.verification])
    metrics.push({
      key: 'verification',
      label: verificationLabel,
      ...(digest.verification === 'failed'
        ? { tone: 'error' as const }
        : digest.verification === 'unverified'
          ? { tone: 'warn' as const }
          : {}),
    })
  }
  if (digest.failures > 0) {
    metrics.push({
      key: 'failures',
      label: t(failuresKey, { count: digest.failures }),
      tone: 'error',
    })
  }
  if (digest.costUsd !== undefined) {
    metrics.push({
      key: 'cost',
      label: t('digest.cost', { usd: formatUsd(digest.costUsd) }),
    })
  }

  return (
    <section className={css.card} role="status" aria-label={t('digest.title')} data-session-digest="">
      <div className={css.head}>
        <strong className={css.title}>{t('digest.title')}</strong>
        <button type="button" className={css.dismiss} onClick={onDismiss}>{t('digest.dismiss')}</button>
      </div>
      <div className={css.turns}>
        <span className={css.turnsLabel}>{t(turnKey, { count: digest.finishedTurns.length })}</span>
        <div className={css.turnLinks}>
          {digest.finishedTurns.map(turn => (
            onJumpToTurn === undefined
              ? <span key={turn} className={css.turnLabel}>{t('chat.turnNavigation.turn', { turn })}</span>
              : (
                <button
                  key={turn}
                  type="button"
                  className={css.turnButton}
                  onClick={() => { onJumpToTurn(turn) }}
                >
                  {t('chat.turnNavigation.turn', { turn })}
                </button>
              )
          ))}
        </div>
      </div>
      {metrics.length > 0 && (
        <p className={css.metrics}>
          {metrics.map((metric, index) => (
            <span key={metric.key}>
              {index > 0 && <span className={css.sep}>{separator}</span>}
              <span data-tone={metric.tone}>{metric.label}</span>
            </span>
          ))}
        </p>
      )}
      {otherSessions !== undefined && (otherSessions.finishedCount > 0 || otherSessions.running > 0) && (
        <div className={css.otherSessions} data-other-sessions-digest="">
          <span className={css.otherLabel}>{t('digest.otherSessions.label')}</span>
          <span className={css.otherSummary}>
            {otherSessions.finishedCount > 0 && t(
              otherSessions.finishedCount === 1
                ? 'digest.otherSessions.finished.one'
                : 'digest.otherSessions.finished.other',
              { count: otherSessions.finishedCount },
            )}
            {otherSessions.finishedCount > 0 && otherSessions.running > 0 && separator}
            {otherSessions.running > 0 && t(
              otherSessions.running === 1
                ? 'digest.otherSessions.running.one'
                : 'digest.otherSessions.running.other',
              { count: otherSessions.running },
            )}
          </span>
          {otherSessions.finished.length > 0 && (
            <div className={css.otherLinks}>
              {otherSessions.finished.map(session => (
                onOpenSession === undefined
                  ? <span key={session.id} className={css.turnLabel}>{session.title}</span>
                  : (
                    <button
                      key={session.id}
                      type="button"
                      className={css.turnButton}
                      onClick={() => { onOpenSession(session.id as SessionId) }}
                    >
                      {session.title}
                    </button>
                  )
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
