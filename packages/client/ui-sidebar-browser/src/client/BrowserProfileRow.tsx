/** General Settings row: keep the agent browser's logins between sessions. */
import { useSyncExternalStore } from 'react'
import { Switch } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './BrowserProfileRow.module.css'

/** What the owner hands the row: the stored choice, and how to change it. */
export interface BrowserProfileRowInjected {
  /** Subscribe to changes of the stored choice. */
  subscribe: (listener: () => void) => () => void
  /** The stored choice; `undefined` while the Host document has not answered or does not expose it. */
  read: () => boolean | undefined
  /** Store a new choice. */
  write: (keep: boolean) => void
}

export type BrowserProfileRowProps = PropsRuntime<'settings.general.item'>
  & PropsLocale<'sidebarBrowser'> & InjectFace<BrowserProfileRowInjected>

/**
 * Render the persistent-profile toggle.
 * @param props - composed Settings slot props.
 * @returns the preference row.
 */
export function BrowserProfileRow({ subscribe, read, write, t }: BrowserProfileRowProps) {
  const keep = useSyncExternalStore(subscribe, read)
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t('settings.profile.title')}</div>
        <div className={css.desc}>{t('settings.profile.description')}</div>
      </div>
      <Switch
        checked={keep === true}
        disabled={keep === undefined}
        onChange={write}
        label={t('settings.profile.title')}
      />
    </div>
  )
}
