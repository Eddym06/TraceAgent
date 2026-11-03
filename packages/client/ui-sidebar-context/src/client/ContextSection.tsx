/**
 * The Context row of the Overview rail: a row that opens downward, like Background Tasks, onto the context
 * occupancy and the MCP tokens, without opening a tab or a window. The MCP rows are read once each time it opens.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutline14, IconGaugeOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import { contextOccupancy } from './context-occupancy.ts'
import { McpTokens, Occupancy, type ContextProps } from './ContextBody.tsx'
import css from './ContextBody.module.css'

/**
 * Render the Context row and, while it is open, what it holds.
 * @param props - the Overview seat's runtime currency, the MCP reader, and copy.
 * @returns the row and its opened content.
 */
export function ContextSection({ useProjection, list, t }: ContextProps): ReactNode {
  const [open, setOpen] = useState(false)
  const occupancy = contextOccupancy(useProjection('contextPressure'))
  return (
    <section data-overview-section="context">
      <button
        type="button"
        role="menuitem"
        data-overview-row
        data-overview-row-id="context"
        aria-expanded={open}
        onClick={() => { setOpen(current => !current) }}
      >
        <IconGaugeOutline16 />
        <span className={css.rowLabel}>{t('row.label')}</span>
        {occupancy !== null && <span className={css.rowMeta}>{`${occupancy.percent}%`}</span>}
        <IconChevronDownOutline14 className={clsx(css.chevron, open && css.chevronOpen)} />
      </button>
      {open && (
        <div className={css.panel} data-context-panel>
          <Occupancy useProjection={useProjection} t={t} />
          <h3 className={css.heading}>{t('mcp.title')}</h3>
          <McpTokens list={list} t={t} />
        </div>
      )}
    </section>
  )
}
