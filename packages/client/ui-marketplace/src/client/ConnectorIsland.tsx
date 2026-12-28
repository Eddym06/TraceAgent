import { useId, useState, type ReactNode } from 'react'
import type { McpActionResult, McpAddInput, McpLaunchers, McpServerRow } from '@eddym06/traceagent-api-remotes/client'
import { Button, IconCloseOutline16, Input, Modal, StateDot, Tag } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale } from '@eddym06/traceagent-client-ui-slots'
import { CONNECTORS, type Connector } from './catalog.ts'
import { accessOf, complete, connectInput, missingLauncher, stateOf } from './connect.ts'
import { ConnectorLogo } from './ConnectorLogo.tsx'
import type { MarketplaceLocaleKey } from './locales.ts'
import css from './Marketplace.module.css'

type Translate = PropsLocale<'marketplace'>['t']

/** Where the missing programs are installed from. */
const LAUNCHER_PAGES: Record<keyof McpLaunchers, string> = {
  npx: 'https://nodejs.org/en/download',
  uvx: 'https://docs.astral.sh/uv/getting-started/installation/',
}

/** Connectors that have a `note.<id>` text. */
function noteKey(connector: Connector, dictionary: Readonly<Record<string, string>>): MarketplaceLocaleKey | undefined {
  const key = `note.${connector.id}`
  return Object.hasOwn(dictionary, key) ? key as MarketplaceLocaleKey : undefined
}

/** Link that opens outside the application. */
function OutLink({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return <a className={css.link} href={href} target="_blank" rel="noreferrer">{children}</a>
}

/** What the connection is doing now, once the server is configured. */
function Status({ row, connector, t }: { row: McpServerRow; connector: Connector; t: Translate }): ReactNode {
  const state = stateOf(row)
  if (state === 'connected') {
    return <p className={css.status} data-tone="ok" role="status"><StateDot state="done" />{t('connectedHint', { count: row.toolCount })}</p>
  }
  if (state === 'failed') {
    return (
      <div className={css.status} data-tone="error" role="alert">
        <StateDot state="error" />
        <div>
          <p>{t('failedHint', { reason: row.problem })}</p>
          <p className={css.quiet}>{t('failedNext')}</p>
        </div>
      </div>
    )
  }
  return (
    <p className={css.status} role="status">
      <StateDot state="ongoing" />
      {t(connector.launch.kind === 'account' ? 'signInHint' : 'connectingHint')}
    </p>
  )
}

/** Props of {@link ConnectorIsland}. */
export interface ConnectorIslandProps {
  readonly connector: Connector
  /** Its configured server, when it has one. */
  readonly row: McpServerRow | undefined
  readonly launchers: McpLaunchers | undefined
  /** Keys that exist, to know which connectors have a note. */
  readonly dictionary: Readonly<Record<string, string>>
  readonly add: (input: McpAddInput) => Promise<McpActionResult>
  readonly remove: (id: string) => Promise<McpActionResult>
  /** The configured servers changed. */
  readonly onChanged: () => void
  readonly onClose: () => void
  readonly t: Translate
}

/**
 * Information window of one connector: what it does, a request to try, the
 * steps with their fields, and where the user's data goes.
 * @param props - the connector, its server, and the actions on it.
 * @returns the dialog.
 */
export function ConnectorIsland({
  connector, row, launchers, dictionary, add, remove, onChanged, onClose, t,
}: ConnectorIslandProps): ReactNode {
  const [values, setValues] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const formId = useId()
  const { name, launch, keyPage } = connector
  const fields = connector.fields ?? []
  const id = connector.id as typeof CONNECTORS[number]['id']
  const access = accessOf(connector)
  const missing = missingLauncher(connector, launchers)
  const note = noteKey(connector, dictionary)

  const act = async (action: () => Promise<McpActionResult>): Promise<void> => {
    setBusy(true)
    setRefusal(null)
    try {
      const result = await action()
      if (result.ok) {
        setValues({})
        onChanged()
      } else setRefusal(result.error ?? '')
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }
  const connect = (): void => {
    void act(() => add(connectInput(connector, values, {
      description: `${name}: ${t(`about.${id}`)}`,
      label: field => `${name} · ${t(`field.${field.label}`)}`,
    })))
  }

  return (
    <Modal open headless title={name} onClose={onClose} className={css.island}>
      <header className={css.islandHead}>
        <ConnectorLogo id={connector.id} name={name} large />
        <div className={css.islandTitle}>
          <h2>{name}</h2>
          <div className={css.tags}>
            <Tag tone="neutral">{t(`maker.${connector.maker}`)}</Tag>
            <Tag>{t(`access.${access}`)}</Tag>
          </div>
        </div>
        <button type="button" className={css.close} aria-label={t('close')} onClick={onClose}><IconCloseOutline16 size={14} /></button>
      </header>
      <div className={css.islandBody}>
        {row !== undefined && <Status row={row} connector={connector} t={t} />}
        <section>
          <h3>{t('about')}</h3>
          <p>{t(`about.${id}`)}</p>
        </section>
        <section>
          <h3>{t('try')}</h3>
          <blockquote className={css.example}>{t(`ask.${id}`)}</blockquote>
        </section>
        {row === undefined && (
          <section>
            <h3>{t('how')}</h3>
            {note !== undefined && <p className={css.note}>{t(note)}</p>}
            <form id={formId} onSubmit={(event) => { event.preventDefault(); connect() }}>
              <ol className={css.steps}>
                {keyPage !== undefined && (
                  <li><span>{t('step.key', { name })} <OutLink href={keyPage}>{t('openKeyPage')}</OutLink></span></li>
                )}
                {fields.length > 0 && (
                  <li>
                    <span>{t('step.fill')}</span>
                    <div className={css.fields}>
                      {fields.map(field => (
                        <label key={field.key} className={css.field}>
                          <span>
                            {t(`field.${field.label}`)}
                            {field.optional === true && <span className={css.quiet}> · {t('optional')}</span>}
                          </span>
                          <Input
                            type={field.secret ? 'password' : 'text'}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder={field.example}
                            value={values[field.key] ?? ''}
                            onChange={(event) => { setValues({ ...values, [field.key]: event.target.value }) }}
                          />
                        </label>
                      ))}
                    </div>
                  </li>
                )}
                <li><span>{t('step.connect')}{launch.kind === 'program' && ` ${t('step.download')}`}</span></li>
                {access === 'account' && <li><span>{t('step.signIn', { name })}</span></li>}
                {access === 'account' && <li><span>{t('step.back')}</span></li>}
                <li><span>{t('step.use')}</span></li>
              </ol>
            </form>
          </section>
        )}
        <section>
          <h3>{t('privacy')}</h3>
          <ul className={css.facts}>
            {fields.some(field => field.secret) && <li>{t('privacy.key')}</li>}
            {access === 'account' && <li>{t('privacy.account', { name })}</li>}
            <li>{launch.kind === 'program' ? t('privacy.program') : t('privacy.remote', { site: new URL(launch.url).host })}</li>
            {connector.maker === 'community' && <li>{t('privacy.community', { name })}</li>}
          </ul>
        </section>
        {row === undefined && missing !== undefined && (
          <p className={css.status} data-tone="error" role="alert">
            <StateDot state="error" />
            <span>{t(`needs.${missing}`)} <OutLink href={LAUNCHER_PAGES[missing]}>{t('getLauncher')}</OutLink></span>
          </p>
        )}
        {refusal !== null && <p className={css.status} data-tone="error" role="alert"><StateDot state="error" />{t('refused', { reason: refusal })}</p>}
      </div>
      <footer className={css.islandFoot}>
        <OutLink href={connector.site}>{t('site')}</OutLink>
        {row === undefined
          ? (
            <Button
              key="connect" type="submit" form={formId} variant="primary"
              disabled={busy || missing !== undefined || !complete(fields, values)}
            >
              {t(busy ? 'connecting' : 'connect')}
            </Button>
          )
          : (
            <Button
              key="disconnect" variant="outline" disabled={busy} className={confirming ? css.danger : undefined}
              onClick={() => { if (confirming) void act(() => remove(row.id)); else setConfirming(true) }}
            >
              {t(confirming ? 'disconnectConfirm' : 'disconnect')}
            </Button>
          )}
      </footer>
    </Modal>
  )
}
