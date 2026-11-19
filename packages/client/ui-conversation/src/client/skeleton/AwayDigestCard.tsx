import type { SessionId } from '@eddym06/traceagent-session/types'
import type { ConversationSlotProps } from '../contract/slots.ts'
import type { AwayDigest } from './away-digest.ts'
import css from './AwayDigestCard.module.css'

interface AwayDigestCardProps {
  digest: AwayDigest
  openSession: (sessionId: SessionId) => void
  onDismiss: () => void
  t: ConversationSlotProps['t']
}

/**
 * The "while you were away" card: how many Sessions finished or still run, with the newest finished ones to open.
 * @param props - the digest, the navigation and dismissal callbacks, and the locale seat.
 * @returns a polite status region; it is announced once, when it appears.
 */
export function AwayDigestCard({ digest, openSession, onDismiss, t }: AwayDigestCardProps) {
  const finishedKey = digest.finishedCount === 1 ? 'digest.finished.one' : 'digest.finished.other'
  const runningKey = digest.running === 1 ? 'digest.running.one' : 'digest.running.other'
  return (
    <section className={css.card} role="status" aria-label={t('digest.title')} data-away-digest="">
      <div className={css.head}>
        <strong className={css.title}>{t('digest.title')}</strong>
        <button type="button" className={css.dismiss} onClick={onDismiss}>{t('digest.dismiss')}</button>
      </div>
      <p className={css.summary}>
        {digest.finishedCount > 0 && t(finishedKey, { count: digest.finishedCount })}
        {digest.finishedCount > 0 && digest.running > 0 && t('digest.separator')}
        {digest.running > 0 && t(runningKey, { count: digest.running })}
      </p>
      {digest.finished.length > 0 && (
        <ul className={css.list}>
          {digest.finished.map(session => (
            <li key={session.id}>
              <button type="button" className={css.session} onClick={() => { openSession(session.id as SessionId) }}>
                {session.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
