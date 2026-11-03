/**
 * The Overview rail: a fixed column to the right of the conversation, always shown, that lists everything the
 * right Sidebar can show — Review, Files, Terminal, the MCP & Skills catalog, Context — plus the session's
 * background tasks. It owns no content: each row is a registration into one of the `sidebar.right.overview.*`
 * seats by the package that knows its data (the file tree knows the change counts, the jobs plugin knows the
 * tasks), so the rail never learns a tab kind. Rows act through `ctx.sidebarRight.openTabIn`, which expands the
 * panel in the same step, so no row needs to touch the layout.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutline14, IconPlugOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import css from './OverviewRail.module.css'

/** The rail's props: the conversation's overview seat, copy, and the rows' child seats. */
export type OverviewRailProps =
  & PropsRuntime<'conversation.session.overview'>
  & PropsLocale<'sidebarRight'>
  & PropsRenderSlots<
    | 'sidebar.right.overview.nav'
    | 'sidebar.right.overview.more'
    | 'sidebar.right.overview.extensions'
    | 'sidebar.right.overview.tasks'
  >

/** A row that acts must call `dismiss`; the rail never closes, so it has nothing to dismiss. */
const dismiss = (): void => {}

/**
 * The Overview rail.
 * @param props - the seat's runtime currency, copy, and the rows' child seats.
 * @returns the heading and the rows.
 */
export function OverviewRail({ t, renderSlot }: OverviewRailProps): ReactNode {
  const [extensionsOpen, setExtensionsOpen] = useState(false)
  return (
    <aside className={css.rail} aria-label={t('overview.title')} data-sidebar-right-overview>
      <div className={css.heading}>{t('overview.title')}</div>
      {renderSlot('sidebar.right.overview.nav', { dismiss })}
      <button
        type="button"
        className={css.row}
        data-overview-row
        aria-expanded={extensionsOpen}
        onClick={() => { setExtensionsOpen(current => !current) }}
      >
        <IconPlugOutline16 className={css.rowIcon} />
        <span className={css.rowLabel}>{t('overview.extensions')}</span>
        <IconChevronDownOutline14 className={clsx(css.chevron, extensionsOpen && css.chevronOpen)} />
      </button>
      {extensionsOpen && (
        <div className={css.submenu} data-overview-extensions>
          {renderSlot('sidebar.right.overview.extensions', { dismiss })}
        </div>
      )}
      {renderSlot('sidebar.right.overview.more', { dismiss })}
      {renderSlot('sidebar.right.overview.tasks', { dismiss })}
    </aside>
  )
}
