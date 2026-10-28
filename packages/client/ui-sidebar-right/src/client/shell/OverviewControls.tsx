/**
 * The header's corner controls: the Overview menu and the sidebar toggle.
 *
 * The Overview menu is the one door to everything the right Sidebar can show —
 * Review, Files, Terminal, the MCP & Skills catalog, the Browser — plus the
 * session's background tasks. It owns no content: each row is a registration
 * into one of the `sidebar.right.overview.*` seats by the package that knows
 * its data (the file tree knows the change counts, the jobs plugin knows the
 * tasks), so the menu never learns a tab kind. Rows act through
 * `ctx.sidebarRight.openTabIn`, which expands the panel in the same step, so
 * no row needs to touch the layout.
 *
 * The toggle is the old expand control made symmetric: it opens a collapsed
 * panel and collapses an expanded one, and reports which through
 * `aria-pressed`. Both buttons share the panel's per-session store, which the
 * slot runtime allows because both seats are session-scoped.
 */
import { useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronDownOutline14, IconListPenOutline16, IconPanelLeftOutline16, IconPlugOutline16, Tooltip,
  useDismissOnOutsidePointer,
} from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import type { createSidebarRightStore } from '../stores.ts'
import css from './OverviewControls.module.css'

/** The controls' props: the header corner seat, the shared store, copy, and the menu's child seats. */
export type OverviewControlsProps =
  & PropsRuntime<'conversation.session.header.corner'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>
  & PropsRenderSlots<
    | 'sidebar.right.overview.nav'
    | 'sidebar.right.overview.more'
    | 'sidebar.right.overview.extensions'
    | 'sidebar.right.overview.tasks'
  >

/**
 * The Overview trigger and menu, then the sidebar toggle.
 * @param props - the corner seat's runtime currency, store, copy, and child seats.
 * @returns the two header buttons and the open menu.
 */
export function OverviewControls({ sessionId, useStore, actions, t, renderSlot }: OverviewControlsProps): ReactNode {
  // A session with no surface yet is collapsed: the panel seat materializes the
  // surface on its own mount, and until then there is nothing expanded.
  const expanded = useStore(state => state.bySession[sessionId]?.layout.expanded ?? false)
  const [open, setOpen] = useState(false)
  const [extensionsOpen, setExtensionsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useDismissOnOutsidePointer(rootRef, open, setOpen)

  const dismiss = (): void => { setOpen(false) }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !open) return
    event.preventDefault()
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div ref={rootRef} className={css.root} onKeyDown={onKeyDown} data-sidebar-right-overview>
      <Tooltip label={t('overview.trigger')} side="bottom" delayMs={500}>
        <button
          ref={triggerRef}
          type="button"
          className={clsx(css.button, open && css.buttonActive)}
          aria-label={t('overview.trigger')}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(current => !current) }}
        >
          <IconListPenOutline16 />
        </button>
      </Tooltip>
      <Tooltip label={t('chrome.toggle')} side="bottom" delayMs={500}>
        <button
          type="button"
          className={clsx(css.button, expanded && css.buttonActive)}
          aria-label={t(expanded ? 'chrome.collapseAria' : 'chrome.expandAria')}
          aria-pressed={expanded}
          data-sidebar-right-expand
          onClick={() => { actions.setExpanded(sessionId, !expanded) }}
        >
          <IconPanelLeftOutline16 className={css.mirrored} />
        </button>
      </Tooltip>
      {open && (
        <div className={css.menu} role="menu" aria-label={t('overview.title')} data-sidebar-right-overview-menu>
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
        </div>
      )}
    </div>
  )
}
