/**
 * The phone header's notification switch. A phone browser only asks for
 * permission in answer to a tap, so the question the desktop asks on load has a
 * button here; it disappears once answered.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import { NS } from './locales.ts'
import css from './NotifyChip.module.css'

/** Full props of the phone header's notification button. */
export type NotifyChipProps = PropsRuntime<'conversation.session.header.mobile'> & PropsLocale<typeof NS>

/**
 * Render the button while the permission is still undecided.
 * @param props - the namespace translator.
 * @returns the button, or null once answered or unsupported.
 */
export function NotifyChip({ t }: NotifyChipProps): ReactNode {
  const [permission, setPermission] = useState(() => (typeof Notification === 'undefined' ? undefined : Notification.permission))
  if (permission !== 'default') return null
  return (
    <button
      type="button"
      className={css.chip}
      aria-label={t('notify.enable')}
      onClick={() => { void Notification.requestPermission().then(setPermission) }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      <span>{t('notify.enableShort')}</span>
    </button>
  )
}
