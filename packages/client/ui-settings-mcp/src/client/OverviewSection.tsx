/**
 * The MCP half of the header Overview menu's "MCP & Skills" submenu: the
 * servers the profile declares, each with a connected/idle dot and its tool
 * count, and a way into the full manager. The list is read once each time the
 * submenu opens (an occurrence only exists while it is showing).
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { StateDot } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { McpManagerSnapshot } from '@eddym06/traceagent-api-remotes/client'
import type { NS } from './index.ts'
import css from './OverviewSection.module.css'

/** What the section asks of its plugin. */
export interface McpOverviewSectionInjected {
  /** Read the profile's MCP rows. */
  readonly list: () => Promise<McpManagerSnapshot>
  /** Open the MCP manager in Settings. */
  readonly manage: () => void
}

/** The section's composed props. */
export type McpOverviewSectionProps =
  & PropsRuntime<'sidebar.right.overview.extensions'>
  & McpOverviewSectionInjected
  & PropsLocale<typeof NS>

/**
 * Render the MCP servers block.
 * @param props - the owner's dismiss, the plugin's operations, and copy.
 * @returns the heading, one row per server, and the manage link.
 */
export function McpOverviewSection({ dismiss, list, manage, t }: McpOverviewSectionProps): ReactNode {
  const [snapshot, setSnapshot] = useState<McpManagerSnapshot | 'failed' | undefined>(undefined)
  useEffect(() => {
    let live = true
    list().then(
      (value) => { if (live) setSnapshot(value) },
      () => { if (live) setSnapshot('failed') },
    )
    return () => { live = false }
  }, [list])
  if (snapshot === undefined) return <p className={css.hint}>{t('loading')}</p>
  if (snapshot === 'failed') return <p className={css.hint}>{t('error')}</p>
  return (
    <section className={css.section} data-overview-section="mcp">
      <h4 className={css.heading}>{t('overviewTitle')}</h4>
      {snapshot.rows.length === 0 && <p className={css.hint}>{t('overviewEmpty')}</p>}
      {snapshot.rows.map(row => (
        <div key={row.id} className={css.item} title={row.description === '' ? row.serverName : row.description}>
          <StateDot state={row.toolCount > 0 ? 'done' : 'idle'} />
          <span className={css.name}>{row.serverName}</span>
          <span className={css.meta}>
            {row.toolCount > 0 ? t('toolCount', { count: row.toolCount }) : t('notConnected')}
          </span>
        </div>
      ))}
      <button type="button" className={css.manage} onClick={() => { manage(); dismiss() }}>
        {t('overviewManage')}
      </button>
    </section>
  )
}
