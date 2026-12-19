/**
 * The Context row of the Overview rail: a row that opens downward, like Background Tasks, onto the context
 * occupancy, the MCP tokens and the skill tokens, without opening a tab or a window. The MCP rows and the skills
 * are read once each time it opens.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutline14 } from '@eddym06/traceagent-client-ui-primitives'
import { contextOccupancy } from './context-occupancy.ts'
import { McpTokens, Occupancy, SkillTokens, type ContextProps } from './ContextBody.tsx'
import css from './ContextBody.module.css'

/**
 * Dynamic Overview gauge icon: needle rotates with context occupancy (`0%`–`100%`)
 * over an inner blue progress arc.
 */
function DynamicGaugeIcon({ percent }: { readonly percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent))
  const angle = -135 + (clamped / 100) * 270
  // Inner arc: radius 4.2 around (8, 8.75), spanning 270deg (75% of 2*pi*4.2 = 19.79).
  const innerArcLen = 19.79
  const innerFill = (clamped / 100) * innerArcLen
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.49 13.26A6.375 6.375 0 1 1 12.51 13.26" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      <path
        d="M5.03 11.72A4.2 4.2 0 1 1 10.97 11.72"
        className={css.gaugeInnerTrack}
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      {clamped > 0 && (
        <path
          d="M5.03 11.72A4.2 4.2 0 1 1 10.97 11.72"
          className={css.gaugeInnerBlue}
          strokeWidth="1.15"
          strokeLinecap="round"
          strokeDasharray={`${innerFill} ${innerArcLen}`}
        />
      )}
      <g
        className={css.gaugeNeedle}
        style={{ transform: `rotate(${angle}deg)`, transformOrigin: '8px 8.75px' }}
      >
        <path d="M8 8.75L8 3.95" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      </g>
      <circle cx="8" cy="8.75" r="1.5" fill="currentColor" />
    </svg>
  )
}

/**
 * Render the Context row and, while it is open, what it holds.
 * @param props - the Overview seat's runtime currency, the MCP and skill readers, and copy.
 * @returns the row and its opened content.
 */
export function ContextSection({ useProjection, list, listSkills, t }: ContextProps): ReactNode {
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
        <DynamicGaugeIcon percent={occupancy?.percent ?? 0} />
        <span className={css.rowLabel}>{t('row.label')}</span>
        {occupancy !== null && <span className={css.rowMeta}>{`${occupancy.percent}%`}</span>}
        <IconChevronDownOutline14 className={clsx(css.chevron, open && css.chevronOpen)} />
      </button>
      {open && (
        <div className={css.panel} data-context-panel>
          <Occupancy useProjection={useProjection} t={t} />
          <h3 className={css.heading}>{t('mcp.title')}</h3>
          <McpTokens list={list} t={t} />
          <h3 className={css.heading}>{t('skills.title')}</h3>
          <SkillTokens listSkills={listSkills} t={t} />
        </div>
      )}
    </section>
  )
}
