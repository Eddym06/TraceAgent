import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { EnvyClockEntryInfo } from '@eddym06/traceagent-envyclock/types'
import type { EnvyClockListing, EnvyClockRemoveInput } from '@eddym06/traceagent-api-remotes/client'
import { Button, IconShieldOutline16, IconTrashOutline16, Tag } from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './EnvyClockSection.module.css'

/** Registration-side Remote face used by the section. */
export interface EnvyClockSectionInjected {
  /** Read what is stored, without the values. */
  list: () => Promise<EnvyClockListing>
  /** Delete one stored value. */
  remove: (place: EnvyClockRemoveInput) => Promise<void>
}

/** Full component props assembled by the Settings slot renderer. */
export type EnvyClockSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'envyclock'>
  & InjectFace<EnvyClockSectionInjected>

type Translate = EnvyClockSectionProps['t']

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One stored value; deleting takes a second press, because the value cannot be brought back. */
function EntryRow({ entry, remove, t }: {
  entry: EnvyClockEntryInfo
  remove: () => Promise<void>
  t: Translate
}): ReactNode {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const press = (): void => {
    if (!confirming) {
      setConfirming(true)
      return
    }
    setBusy(true)
    setError(undefined)
    remove().catch((cause: unknown) => {
      setBusy(false)
      setConfirming(false)
      setError(messageOf(cause))
    })
  }

  return (
    <li className={css.row}>
      <div className={css.rowHead}>
        <span className={css.label}>{entry.label}</span>
        <code className={css.name}>{entry.name}</code>
        <Tag tone={entry.commands === 'allow' ? 'warning' : 'neutral'}>
          {t(entry.commands === 'allow' ? 'commandsAllow' : 'commandsAsk')}
        </Tag>
        <Button
          className={css.delete}
          size="sm"
          variant={confirming ? 'outline' : 'ghost'}
          icon={<IconTrashOutline16 size={14} />}
          disabled={busy}
          aria-label={`${t(confirming ? 'deleteConfirm' : 'delete')} ${entry.name}`}
          onBlur={() => { setConfirming(false) }}
          onClick={press}
        >
          {t(confirming ? 'deleteConfirm' : 'delete')}
        </Button>
      </div>
      <p className={css.hint}>{entry.purpose}</p>
      <p className={css.hint}>
        {[
          entry.scope === 'global' ? t('scopeGlobal') : entry.workspace,
          entry.hosts.length === 0 ? t('noHosts') : `${t('hosts')} ${entry.hosts.join(', ')}`,
          t('updated', { when: new Date(entry.updatedAt).toLocaleDateString() }),
        ].join(' · ')}
      </p>
      {error !== undefined && <p className={css.error} role="alert">{t('deleteError', { reason: error })}</p>}
    </li>
  )
}

/**
 * Render the EnvyClock settings section: what is stored, never the values.
 * @param props - see {@link EnvyClockSectionProps}.
 * @returns the section body.
 */
export function EnvyClockSection({ list, remove, t }: EnvyClockSectionProps): ReactNode {
  const [listing, setListing] = useState<EnvyClockListing>()
  const [error, setError] = useState<string>()

  const load = useCallback(async (): Promise<void> => {
    try {
      setListing(await list())
      setError(undefined)
    } catch (cause) {
      setError(messageOf(cause))
    }
  }, [list])

  useEffect(() => { void load() }, [load])

  return (
    <section className={css.section}>
      <header>
        <h3 className={css.title}>{t('settingsTitle')}</h3>
        <p className={css.hint}>{t('settingsSubtitle')}</p>
      </header>
      {error !== undefined && (
        <p className={css.error} role="alert">
          {t('loadError', { reason: error })}
          <Button size="sm" onClick={() => { void load() }}>{t('retry')}</Button>
        </p>
      )}
      {listing === undefined
        ? error === undefined && <p className={css.hint}>{t('loading')}</p>
        : (
          <>
            {listing.entries.length === 0
              ? (
                <div className={css.empty}>
                  <IconShieldOutline16 aria-hidden="true" />
                  <p>{t('empty')}</p>
                  <p className={css.hint}>{t('emptyHint')}</p>
                </div>
              )
              : (
                <ul className={css.list}>
                  {listing.entries.map(entry => (
                    <EntryRow
                      key={JSON.stringify([entry.name, entry.scope, entry.workspace])}
                      entry={entry}
                      t={t}
                      remove={async () => {
                        const { name, scope, workspace } = entry
                        await remove({ name, scope, ...workspace === undefined ? {} : { workspace } })
                        await load()
                      }}
                    />
                  ))}
                </ul>
              )}
            <p className={css.hint}>{t(listing.protection === 'windows-account' ? 'protectionWindows' : 'protectionFile')}</p>
          </>
        )}
    </section>
  )
}
