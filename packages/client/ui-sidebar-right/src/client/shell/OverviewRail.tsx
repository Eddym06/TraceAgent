/**
 * The Overview island: a floating toggle at the conversation's top-right corner. Closed it is one pill; open it
 * drops a glass card holding everything the right Sidebar can show — Review, Files, Terminal, the MCP & Skills
 * catalog, Context — plus the session's background tasks.
 *
 * It owns no content: each row is a registration into one of the `sidebar.right.overview.*` seats by the package
 * that knows its data (the file tree knows the change counts, the jobs plugin knows the tasks), so the island
 * never learns a tab kind. Rows act through `ctx.sidebarRight.openTabIn`, which expands the panel in the same
 * step, and then call `dismiss`, which folds the island back into its pill.
 *
 * The island floats, so the transcript keeps its full width; nothing reserves a column for it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconChevronDownOutline14, IconGaugeOutline16, IconPlugOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import css from './OverviewRail.module.css'

/** The island's props: the conversation's overview seat, copy, and the rows' child seats. */
export type OverviewRailProps =
  & PropsRuntime<'conversation.session.overview'>
  & PropsLocale<'sidebarRight'>
  & PropsRenderSlots<
    | 'sidebar.right.overview.nav'
    | 'sidebar.right.overview.more'
    | 'sidebar.right.overview.extensions'
    | 'sidebar.right.overview.tasks'
  >

/**
 * The Overview island.
 * @param props - the seat's runtime currency, copy, and the rows' child seats.
 * @returns the toggle and, while open, the rows it unfolds.
 */
export function OverviewRail({ t, renderSlot }: OverviewRailProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [extensionsOpen, setExtensionsOpen] = useState(false)
  const island = useRef<HTMLElement | null>(null)

  // An open island covers the transcript, so a pointer landing anywhere else folds it.
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent): void => {
      if (island.current?.contains(event.target as Node) !== true) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => { document.removeEventListener('pointerdown', away) }
  }, [open])

  /** Folding is what a row does after acting on its tab. */
  const dismiss = useCallback((): void => { setOpen(false) }, [])

  return (
    <aside
      ref={island}
      className={css.island}
      aria-label={t('overview.title')}
      data-sidebar-right-overview
      data-open={open || undefined}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false)
      }}
    >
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
    </aside>
  )
}
