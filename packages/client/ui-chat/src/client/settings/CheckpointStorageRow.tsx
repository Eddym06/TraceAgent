/** Read-only checkpoint storage summary in General Settings. */
import { useEffect, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionCheckpointUsageValue } from '@eddym06/traceagent-api-session-controller/types'
import css from './TranscriptViewRow.module.css'

export interface CheckpointStorageRowInjected {
  loadCheckpointUsage: () => Promise<SessionCheckpointUsageValue>
}

export type CheckpointStorageRowProps = PropsRuntime<'settings.general.item'>
  & PropsLocale<'chat'> & InjectFace<CheckpointStorageRowInjected>

export function CheckpointStorageRow({ loadCheckpointUsage, t }: CheckpointStorageRowProps) {
  const [usage, setUsage] = useState<SessionCheckpointUsageValue | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void loadCheckpointUsage().then(
      (value) => { if (active) setUsage(value) },
      () => { if (active) setFailed(true) },
    )
    return () => { active = false }
  }, [loadCheckpointUsage])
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
    </div>
  </div>
}
