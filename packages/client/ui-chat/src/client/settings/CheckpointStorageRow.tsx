/** Read-only checkpoint storage summary in General Settings. */
import { useEffect, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {
  SessionCheckpointStorageBySessionValue, SessionCheckpointUsageValue,
} from '@eddym06/traceagent-api-session-controller/types'
import css from './TranscriptViewRow.module.css'

export interface CheckpointStorageRowInjected {
  loadCheckpointUsage: () => Promise<SessionCheckpointUsageValue>
  loadCheckpointStorageBySession: () => Promise<SessionCheckpointStorageBySessionValue>
}

export type CheckpointStorageRowProps = PropsRuntime<'settings.general.item'>
  & PropsLocale<'chat'> & InjectFace<CheckpointStorageRowInjected>

export function CheckpointStorageRow({ loadCheckpointUsage, loadCheckpointStorageBySession, t }: CheckpointStorageRowProps) {
  const [usage, setUsage] = useState<SessionCheckpointUsageValue | null>(null)
  const [bySession, setBySession] = useState<SessionCheckpointStorageBySessionValue | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void Promise.all([loadCheckpointUsage(), loadCheckpointStorageBySession()]).then(
      ([value, sessions]) => {
        if (!active) return
        setUsage(value)
        setBySession(sessions)
      },
      () => { if (active) setFailed(true) },
    )
    return () => { active = false }
  }, [loadCheckpointUsage, loadCheckpointStorageBySession])
  const description = failed ? t('settings.checkpoint.failed')
    : usage === null ? t('settings.checkpoint.loading')
      : !usage.available ? t('settings.checkpoint.unavailable')
        : t('settings.checkpoint.usage', {
          bytes: new Intl.NumberFormat().format(usage.bytesTotal),
          blobs: usage.blobs,
          manifests: usage.manifests,
        })
  return <div className={css.row}>
    <div className={css.rowText}>
      <div className={css.title}>{t('settings.checkpoint.title')}</div>
      <div className={css.desc}>{description}</div>
      {bySession?.available === true && bySession.sessions.length > 0 && (
        <div className={css.checkpointSessions}>
          {bySession.sessions.map(session => (
            <div className={css.checkpointSession} key={session.sessionId}>
              <span className={css.checkpointSessionName}>{session.sessionName}</span>
              <span>{t('settings.checkpoint.sessionUsage', {
                files: session.fileCount,
                manifests: session.manifestCount,
                bytes: new Intl.NumberFormat().format(session.bytesTotal),
              })}</span>
              <span>{new Date(session.newestCapturedAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  </div>
}
