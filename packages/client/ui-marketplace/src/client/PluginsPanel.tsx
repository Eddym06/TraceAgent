import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  McpActionResult, McpAddInput, McpLaunchers, McpManagerSnapshot, McpServerRow,
} from '@eddym06/traceagent-api-remotes/client'
import {
  Button, IconPlugOutline16, IconSearchOutline16, Input, Pill, StateDot,
} from '@eddym06/traceagent-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { CATEGORIES, CONNECTORS, type Connector, type ConnectorCategory } from './catalog.ts'
import { accessOf, matches, stateOf } from './connect.ts'
import { ConnectorIsland } from './ConnectorIsland.tsx'
import { ConnectorLogo } from './ConnectorLogo.tsx'
import { en } from './locales.ts'
import css from './Marketplace.module.css'

/** How often the connection states are read while the page is open. */
const REFRESH_MS = 4000

/** Registration-side actions of the page. */
export interface PluginsPanelInjected {
  /** Read the configured MCP servers. */
  list: () => Promise<McpManagerSnapshot>
  /** Look for the programs that start servers. */
  launchers: () => Promise<McpLaunchers>
  /** Add one server. */
  add: (input: McpAddInput) => Promise<McpActionResult>
  /** Remove one server by its Loader entry id. */
  remove: (id: string) => Promise<McpActionResult>
  /** Open the settings where any MCP server can be added by hand. */
  manage: () => void
}

/** Full props of the page. */
export type PluginsPanelProps = PropsRuntime<'main'> & PropsLocale<'marketplace'> & InjectFace<PluginsPanelInjected>

type Translate = PluginsPanelProps['t']

/** One card of the grid. */
function Card({ name, id, about, foot, row, onOpen, t }: {
  name: string
  id: string
  about: string
  foot: string
  row: McpServerRow | undefined
  onOpen: () => void
  t: Translate
}): ReactNode {
  const state = stateOf(row)
  return (
    <button type="button" className={css.card} data-connector={id} data-state={state} onClick={onOpen}>
      <ConnectorLogo id={id} name={name} />
      <span className={css.cardText}>
        <span className={css.cardName}>{name}</span>
        <span className={css.cardAbout}>{about}</span>
        <span className={css.cardFoot}>
          {state === 'available'
            ? foot
            : (
              <>
                <StateDot state={state === 'connected' ? 'done' : state === 'failed' ? 'error' : 'ongoing'} />
                {t(`state.${state}`)}
              </>
            )}
        </span>
      </span>
    </button>
  )
}

/**
 * The Plugins page: every connector by category, with the connected ones first.
 * @param props - composed slot props.
 * @returns the page.
 */
export function PluginsPanel({ list, launchers: findLaunchers, add, remove, manage, t }: PluginsPanelProps): ReactNode {
  const [rows, setRows] = useState<readonly McpServerRow[]>([])
  const [failed, setFailed] = useState(false)
  const [launchers, setLaunchers] = useState<McpLaunchers>()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<ConnectorCategory>()
  const [openId, setOpenId] = useState<string>()

  const refresh = useCallback(async () => {
    try {
      setRows((await list()).rows)
      setFailed(false)
    } catch {
      // The Remote call is the only failure here; the page says so and keeps the last rows.
      setFailed(true)
    }
  }, [list])
  useEffect(() => {
    void refresh()
    // Without an answer the page warns about nothing, and the connection reports its own failure.
    findLaunchers().then(setLaunchers, () => {})
    const timer = setInterval(() => { void refresh() }, REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [refresh, findLaunchers])

  const byName = useMemo(() => new Map(rows.map(row => [row.serverName, row])), [rows])
  const shown = useMemo(() => CONNECTORS.filter(connector =>
    (category === undefined || connector.category === category)
    && matches(query, [connector.name, t(`about.${connector.id}`), t(`category.${connector.category}`)])), [category, query, t])
  const own = rows.filter(row => category === undefined
    && !CONNECTORS.some(connector => connector.id === row.serverName)
    && matches(query, [row.serverName, row.description]))
  const mine = shown.filter(connector => byName.has(connector.id))
  const open: Connector | undefined = CONNECTORS.find(connector => connector.id === openId)

  const card = (connector: typeof CONNECTORS[number]): ReactNode => (
    <Card
      key={connector.id} id={connector.id} name={connector.name} about={t(`about.${connector.id}`)}
      foot={t(`access.${accessOf(connector)}`)} row={byName.get(connector.id)} t={t}
      onOpen={() => { setOpenId(connector.id) }}
    />
  )
  return (
    <div className={css.page}>
      <div className={css.column}>
        <header className={css.head}>
          <span className={css.headIcon} aria-hidden="true"><IconPlugOutline16 size={22} /></span>
          <div className={css.headText}>
            <h1>{t('plugins')}</h1>
            <p>{t('subtitle')}</p>
          </div>
          <Button variant="outline" onClick={manage}>{t('ownServer')}</Button>
        </header>
        <div className={css.tools}>
          <Input
            type="search" icon={<IconSearchOutline16 size={14} />} aria-label={t('search')} placeholder={t('search')}
            value={query} onChange={(event) => { setQuery(event.target.value) }}
          />
          <div className={css.filters} role="group" aria-label={t('filter')}>
            <Pill active={category === undefined} onClick={() => { setCategory(undefined) }}>{t('category.all')}</Pill>
            {CATEGORIES.map(item => (
              <Pill key={item} active={category === item} onClick={() => { setCategory(item) }}>{t(`category.${item}`)}</Pill>
            ))}
          </div>
        </div>
        {failed && (
          <p className={css.status} data-tone="error" role="alert">
            <StateDot state="error" />{t('loadFailed')}
            <Button size="sm" onClick={() => { void refresh() }}>{t('retry')}</Button>
          </p>
        )}
        {mine.length + own.length > 0 && (
          <section className={css.group} data-group="yours">
            <h2>{t('yours')}</h2>
            <div className={css.grid}>
              {mine.map(card)}
              {own.map(row => (
                <Card
                  key={row.id} id={row.serverName} name={row.serverName} about={row.description || t('own.about')}
                  foot={t('own.manage')} row={row} t={t} onOpen={manage}
                />
              ))}
            </div>
          </section>
        )}
        {CATEGORIES.map((item) => {
          const cards = shown.filter(connector => connector.category === item && !byName.has(connector.id))
          return cards.length > 0 && (
            <section key={item} className={css.group} data-group={item}>
              <h2>{t(`category.${item}`)}</h2>
              <div className={css.grid}>{cards.map(card)}</div>
            </section>
          )
        })}
        {shown.length + own.length === 0 && (
          <div className={css.empty}>
            <p>{t('noMatch', { query })}</p>
            <p className={css.quiet}>{t('noMatchHint')}</p>
          </div>
        )}
      </div>
      {open !== undefined && (
        <ConnectorIsland
          key={open.id} connector={open} row={byName.get(open.id)} launchers={launchers} dictionary={en}
          add={add} remove={remove} onChanged={() => { void refresh() }} onClose={() => { setOpenId(undefined) }} t={t}
        />
      )}
    </div>
  )
}
