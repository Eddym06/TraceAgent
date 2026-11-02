/**
 * The Context tab's body: how full the model's context is, how that splits into system prompt, tool
 * definitions and messages, and the MCP servers whose tools the agent can call.
 *
 * Occupancy comes from the `contextPressure` projection and the composition from `contextBreakdown`; the
 * ring and bar show nothing until a provider reports both a figure and a route capacity.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { McpManagerSnapshot } from '@eddym06/traceagent-api-remotes/client'
// Type-only: the `contextPressure` / `contextBreakdown` projection key merges.
import type {} from '@eddym06/traceagent-token-meter/client'
import { StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { contextOccupancy } from './context-occupancy.ts'
import type { NS } from './locales.ts'
import css from './ContextBody.module.css'

/** Ring geometry: 56px viewBox, 5px stroke. */
const RADIUS = 23
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** Legend rows, in bar-segment order; each color class carries the shared swatch/segment tint. */
const ROWS = [
  { key: 'systemTokens', label: 'body.system', color: css.colorSystem },
  { key: 'toolsTokens', label: 'body.tools', color: css.colorTools },
  { key: 'messageTokens', label: 'body.messages', color: css.colorMessages },
] as const

/** What the body asks of its plugin. */
export interface ContextBodySource {
  /** Read the profile's MCP rows. */
  readonly list: () => Promise<McpManagerSnapshot>
}

/** The body's composed props: the tab it draws, the session's projections, and its copy. */
export type ContextBodyProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<typeof NS>

/**
 * Compact token count: plain below one thousand, then `K` or `M` with at most one decimal.
 * @param value - token count.
 * @returns the compact text.
 */
export function formatTokens(value: number): string {
  const scaled = (candidate: number): string => candidate >= 100
    ? String(Math.round(candidate))
    : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

/** The ring, headline, composition bar and legend. */
function Occupancy({ useProjection, t }: Pick<ContextBodyProps, 'useProjection'> & Pick<ContextBodyProps, 't'>): ReactNode {
  const pressure = useProjection('contextPressure')
  const breakdown = useProjection('contextBreakdown')
  const context = contextOccupancy(pressure)
  if (context === null) return <p className={css.hint}>{t('body.empty')}</p>
  const { percent } = context
  // The bar's overall length stays the provider-exact percent; the heuristic breakdown only proportions its
  // colored parts. A zero-width part is dropped: `.segment`'s min-width would paint a sliver at 0%.
  const total = breakdown === undefined ? 0 : breakdown.systemTokens + breakdown.toolsTokens + breakdown.messageTokens
  const parts = breakdown === undefined || total === 0
    ? [{ key: 'total', color: undefined, width: percent }]
    : ROWS.map(row => ({ key: row.key, color: row.color, width: percent * breakdown[row.key] / total }))
  return (
    <>
      <div className={css.summary}>
        <svg
          className={css.ring}
          viewBox="0 0 56 56"
          width="56"
          height="56"
          role="img"
          aria-label={t('body.aria', { percent: `${percent}%` })}
        >
          <circle className={css.track} cx="28" cy="28" r={RADIUS} />
          <circle
            className={css.fill}
            cx="28"
            cy="28"
            r={RADIUS}
            strokeDasharray={`${CIRCUMFERENCE * percent / 100} ${CIRCUMFERENCE}`}
            transform="rotate(-90 28 28)"
          />
        </svg>
        <div className={css.figures}>
          <span className={css.percent}>{`${percent}%`}</span>
          <span className={css.caption}>{t('body.used')}</span>
          {/* `~`: usedTokens prefers projectedTokens, whose surface delta is heuristically repriced. */}
          <span className={css.tokens}>{`~${formatTokens(context.usedTokens)} / ${formatTokens(context.contextWindow)}`}</span>
        </div>
      </div>
      <div className={css.bar}>
        {parts.filter(part => part.width > 0).map(part => (
          <div
            key={part.key}
            className={part.color === undefined ? css.segment : `${css.segment} ${part.color}`}
            style={{ width: `${part.width}%` }}
          />
        ))}
      </div>
      {breakdown !== undefined && (
        <dl className={css.rows}>
          {ROWS.map(row => (
            <div key={row.key} className={css.row}>
              <dt>
                <span className={`${css.swatch} ${row.color}`} aria-hidden />
                {t(row.label)}
              </dt>
              <dd>{`~${formatTokens(breakdown[row.key])}`}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

/** The MCP servers the profile declares, each with its live tool count. */
function McpTools({ list, t }: ContextBodySource & Pick<ContextBodyProps, 't'>): ReactNode {
  const [snapshot, setSnapshot] = useState<McpManagerSnapshot | 'failed' | undefined>(undefined)
  useEffect(() => {
    let live = true
    list().then(
      (value) => { if (live) setSnapshot(value) },
      () => { if (live) setSnapshot('failed') },
    )
    return () => { live = false }
  }, [list])
  if (snapshot === undefined) return <p className={css.hint}>{t('mcp.loading')}</p>
  if (snapshot === 'failed') return <p className={css.hint}>{t('mcp.error')}</p>
  if (snapshot.rows.length === 0) return <p className={css.hint}>{t('mcp.empty')}</p>
  return (
    <div className={css.servers}>
      {snapshot.rows.map(row => (
        <div key={row.id} className={css.server} title={row.description === '' ? row.serverName : row.description}>
          <StateDot state={row.toolCount > 0 ? 'done' : 'idle'} />
          <span className={css.name}>{row.serverName}</span>
          <span className={css.meta}>
            {row.toolCount > 0
              ? t(row.toolCount === 1 ? 'mcp.toolCount.one' : 'mcp.toolCount.other', { count: row.toolCount })
              : t('mcp.notConnected')}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * Bind the body to its data source.
 * @param source - the MCP rows reader.
 * @returns the body component.
 */
export function createContextBody(source: ContextBodySource): (props: ContextBodyProps) => ReactNode {
  return function ContextBody({ useProjection, t }: ContextBodyProps): ReactNode {
    return (
      <div className={css.root} data-context-body>
        <section className={css.section}>
          <h3 className={css.heading}>{t('body.window')}</h3>
          <Occupancy useProjection={useProjection} t={t} />
        </section>
        <section className={css.section} data-context-mcp>
          <h3 className={css.heading}>{t('mcp.title')}</h3>
          <McpTools list={source.list} t={t} />
        </section>
      </div>
    )
  }
}
