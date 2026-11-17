/**
 * The header's corner control: the toggle that opens and collapses the right Sidebar panel.
 *
 * The Overview itself is a floating island in the conversation's top-right corner (see `OverviewRail`), so the
 * corner carries no menu. The toggle opens a collapsed panel and collapses an expanded one, and reports which
 * through `aria-pressed`. It shares the panel's per-session store, which the slot runtime allows because both
 * seats are session-scoped.
 */
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconPanelLeftOutline16, Tooltip } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '../contract/slots.ts'
import type { createSidebarRightStore } from '../stores.ts'
import css from './OverviewControls.module.css'

/** The control's props: the header corner seat, the shared store, and copy. */
export type OverviewControlsProps =
  & PropsRuntime<'conversation.session.header.corner'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>

/**
 * The sidebar toggle.
 * @param props - the corner seat's runtime currency, store, and copy.
 * @returns the toggle button.
 */
export function OverviewControls({ sessionId, useStore, actions, t }: OverviewControlsProps): ReactNode {
  // A session with no surface yet is collapsed: the panel seat materializes the
  // surface on its own mount, and until then there is nothing expanded.
  const expanded = useStore(state => state.bySession[sessionId]?.layout.expanded ?? false)
  return (
    <div className={css.root}>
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
    </div>
  )
}
