/**
 * The Overview: what the right Sidebar can show — Review, Files, Terminal, the MCP & Skills catalog, Context —
 * plus the session's background tasks, as a glass island at the top of its own column.
 *
 * It owns no content: each row is a registration into one of the `sidebar.right.overview.*` seats by the package
 * that knows its data (the file tree knows the change counts, the jobs plugin knows the tasks), so the island
 * never learns a tab kind. Rows act through `ctx.sidebarRight.openTabIn`, which expands the panel in the same
 * step.
 *
 * The island opens on mount and holds its own column width, so the transcript keeps the room it always had.
 * Folding it is a gesture, not a preference: the state is component-local and a reload opens it again. It also
 * steps aside while the right panel is expanded, because that panel takes the space.
 */
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutline14, IconGaugeOutline16, IconPlugOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import type { createSidebarRightStore } from '../stores.ts'
import css from './OverviewRail.module.css'

/** The island's props: the conversation's overview seat, the panel's store, copy, and the rows' child seats. */
export type OverviewRailProps =
  & PropsRuntime<'conversation.session.overview'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>
  & PropsRenderSlots<
    | 'sidebar.right.overview.nav'
    | 'sidebar.right.overview.more'
    | 'sidebar.right.overview.extensions'
    | 'sidebar.right.overview.tasks'
  >

/**
 * The Overview island.
 * @param props - the seat's runtime currency, the panel's store, copy, and the rows' child seats.
 * @returns the island, or nothing while the right panel is expanded.
 */
export function OverviewRail({ sessionId, useStore, t, renderSlot }: OverviewRailProps): ReactNode {
  // Opened on every mount: the fold below is a gesture for the moment, never a saved preference.
  const [open, setOpen] = useState(true)
  const [extensionsOpen, setExtensionsOpen] = useState(false)
  const expanded = useStore(state => state.bySession[sessionId]?.layout.expanded ?? false)

  /** A row acts on its own tab and then says it is done; the island has nothing of its own to close. */
  const dismiss = useCallback((): void => {}, [])

  // The expanded panel owns this edge; the island returns when the panel folds.
  if (expanded) return null

  return (
    <aside
      className={css.rail}
      aria-label={t('overview.title')}
      data-sidebar-right-overview
      data-open={open || undefined}
    >
      <div className={css.island}>
        <button
          type="button"
          className={css.toggle}
          aria-expanded={open}
          data-overview-toggle
          onClick={() => { setOpen(current => !current) }}
        >
          <IconGaugeOutline16 className={css.toggleIcon} />
          <span className={css.toggleLabel}>{t('overview.title')}</span>
          <IconChevronDownOutline14 className={clsx(css.chevron, open && css.chevronOpen)} />
        </button>
        {open && (
          <div className={css.panel} data-overview-panel>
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
          </div>
        )}
      </div>
    </aside>
  )
}
