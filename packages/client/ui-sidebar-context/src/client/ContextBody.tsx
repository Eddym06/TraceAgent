/**
 * What the Overview's Context row shows when it is open: how full the model's context is, how that splits
 * into system prompt, tool definitions and messages, the tokens the MCP servers' tool definitions cost, and the
 * tokens the skill catalog costs.
 *
 * Occupancy comes from the `contextPressure` projection and the composition from `contextBreakdown`; the
 * ring and bar show nothing until a provider reports both a figure and a route capacity.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { McpManagerSnapshot, SkillManagerSnapshot } from '@eddym06/traceagent-api-remotes/client'
// Type-only: the `contextPressure` / `contextBreakdown` projection key merges.
import type {} from '@eddym06/traceagent-token-meter/client'
import { StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import { contextOccupancy } from './context-occupancy.ts'
import type { NS, SidebarContextKey } from './locales.ts'
import css from './ContextBody.module.css'

/** Ring geometry: 56px viewBox, 5px stroke. */
const RADIUS = 23
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const COLOR_STOPS: readonly { readonly at: number; readonly rgb: readonly [number, number, number] }[] = [
  { at: 0, rgb: [148, 155, 168] },   // normal neutral
  { at: 25, rgb: [34, 211, 238] },   // cyan
  { at: 50, rgb: [52, 211, 153] },   // green
  { at: 75, rgb: [250, 204, 21] },   // yellow
  { at: 95, rgb: [239, 68, 68] },    // red
]

function interpolateGaugeColor(percent: number): string {
  const clamped = Math.max(0, Math.min(100, percent))
  for (let index = 1; index < COLOR_STOPS.length; index++) {
    const prev = COLOR_STOPS[index - 1]
    const next = COLOR_STOPS[index]
    if (prev === undefined || next === undefined) continue
    if (clamped <= next.at) {
      const t = (clamped - prev.at) / (next.at - prev.at)
      const r = Math.round(prev.rgb[0] + (next.rgb[0] - prev.rgb[0]) * t)
      const g = Math.round(prev.rgb[1] + (next.rgb[1] - prev.rgb[1]) * t)
      const b = Math.round(prev.rgb[2] + (next.rgb[2] - prev.rgb[2]) * t)
      return `rgb(${r},${g},${b})`
    }
  }
  const last = COLOR_STOPS[COLOR_STOPS.length - 1]
  const [r, g, b] = last?.rgb ?? [239, 68, 68]
  return `rgb(${r},${g},${b})`
}

/** Legend rows, in bar-segment order; each color class carries the shared swatch/segment tint. */
const ROWS = [
  { key: 'systemTokens', label: 'body.system', color: css.colorSystem },
  { key: 'toolsTokens', label: 'body.tools', color: css.colorTools },
  { key: 'messageTokens', label: 'body.messages', color: css.colorMessages },
] as const

/** What the Context row asks of its plugin. */
export interface ContextSource {
  /** Read the profile's MCP rows. */
  readonly list: () => Promise<McpManagerSnapshot>
  /** Read the installed skills. */
  readonly listSkills: () => Promise<SkillManagerSnapshot>
}

/** The row's composed props: the Overview seat, the session's projections, and its copy. */
export type ContextProps = PropsRuntime<'sidebar.right.overview.more'> & PropsLocale<typeof NS> & ContextSource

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
export function Occupancy({ useProjection, t }: Pick<ContextProps, 'useProjection' | 't'>): ReactNode {
  const pressure = useProjection('contextPressure')
  const breakdown = useProjection('contextBreakdown')
  const context = contextOccupancy(pressure)
  if (context === null) return <p className={css.hint}>{t('body.empty')}</p>
  const { percent } = context
  const ringEndColor = interpolateGaugeColor(percent)
  const ringStartColor = interpolateGaugeColor(Math.max(0, percent - 18))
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
          <defs>
            <linearGradient id="ta-context-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={ringStartColor} />
              <stop offset="100%" stopColor={ringEndColor} />
            </linearGradient>
          </defs>
          <circle className={css.track} cx="28" cy="28" r={RADIUS} />
          <circle
            className={css.fill}
            cx="28"
            cy="28"
            r={RADIUS}
            stroke="url(#ta-context-ring-grad)"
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

/** One line of a token list: what costs the tokens and how many. */
interface TokenEntry {
  readonly key: string
  readonly name: string
  readonly title: string
  readonly tokens: number
}

/** The copy a token list reads, one key per state. */
interface TokenCopy {
  readonly loading: SidebarContextKey
  readonly error: SidebarContextKey
  readonly none: SidebarContextKey
  readonly total: SidebarContextKey
  readonly item: SidebarContextKey
  readonly idle: SidebarContextKey
}

const MCP_COPY: TokenCopy = {
  loading: 'mcp.loading', error: 'mcp.error', none: 'mcp.none', total: 'mcp.total', item: 'mcp.serverTokens', idle: 'mcp.notConnected',
}

const SKILL_COPY: TokenCopy = {
  loading: 'skills.loading', error: 'skills.error', none: 'skills.none', total: 'skills.total', item: 'skills.itemTokens', idle: 'skills.userOnly',
}

function mcpEntries(snapshot: McpManagerSnapshot): readonly TokenEntry[] {
  return snapshot.rows.map(row => ({
    key: row.id,
    name: row.serverName,
    title: row.description === '' ? row.serverName : row.description,
    tokens: row.toolTokens,
  }))
}

function skillEntries(snapshot: SkillManagerSnapshot): readonly TokenEntry[] {
  return snapshot.skills.map(skill => ({
    key: skill.name,
    name: skill.name,
    title: skill.description === '' ? skill.name : skill.description,
    tokens: skill.catalogTokens,
  }))
}

/**
 * Read a list once on mount and show its token total and one line per entry.
 * @param props - the reader, how to turn its value into entries, the copy keys, and the translator.
 * @returns the total and the lines, or a line that says why there are none.
 */
function TokenList<T>({ load, entries, copy, t }: {
  readonly load: () => Promise<T>
  readonly entries: (value: T) => readonly TokenEntry[]
  readonly copy: TokenCopy
  readonly t: ContextProps['t']
}): ReactNode {
  const [value, setValue] = useState<{ readonly entries: readonly TokenEntry[] } | 'failed' | undefined>(undefined)
  useEffect(() => {
    let live = true
    load().then(
      (loaded) => { if (live) setValue({ entries: entries(loaded) }) },
      () => { if (live) setValue('failed') },
    )
    return () => { live = false }
  }, [load, entries])
  if (value === undefined) return <p className={css.hint}>{t(copy.loading)}</p>
  if (value === 'failed') return <p className={css.hint}>{t(copy.error)}</p>
  const total = value.entries.reduce((sum, entry) => sum + entry.tokens, 0)
  if (total === 0) return <p className={css.hint}>{t(copy.none)}</p>
  return (
    <>
      <div className={css.mcpTotal}>{t(copy.total, { tokens: formatTokens(total) })}</div>
      <div className={css.servers}>
        {value.entries.map(entry => (
          <div key={entry.key} className={css.server} title={entry.title}>
            <StateDot state={entry.tokens > 0 ? 'done' : 'idle'} />
            <span className={css.name}>{entry.name}</span>
            <span className={css.meta}>
              {entry.tokens > 0 ? t(copy.item, { tokens: formatTokens(entry.tokens) }) : t(copy.idle)}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}

/**
 * The tokens each MCP server's tool definitions cost every request, and their total.
 * @param props - the MCP reader and the translator.
 * @returns the MCP token block.
 */
export function McpTokens({ list, t }: Pick<ContextSource, 'list'> & Pick<ContextProps, 't'>): ReactNode {
  return <TokenList load={list} entries={mcpEntries} copy={MCP_COPY} t={t} />
}

/**
 * The tokens each skill's line in the model's skill catalog costs every request, and their total. A skill only
 * the user can start is not in the catalog and costs nothing.
 * @param props - the skill reader and the translator.
 * @returns the skill token block.
 */
export function SkillTokens({ listSkills, t }: Pick<ContextSource, 'listSkills'> & Pick<ContextProps, 't'>): ReactNode {
  return <TokenList load={listSkills} entries={skillEntries} copy={SKILL_COPY} t={t} />
}
