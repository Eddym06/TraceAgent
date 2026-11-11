/**
 * The Terminal row of the header Overview menu: opens the terminal tab in the
 * session the menu was drawn for. The menu styles the `button`, so the row
 * carries only its glyph and label.
 */
import type { ReactNode } from 'react'
import { IconTerminalOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import css from './OverviewRow.module.css'

/** What the row asks of its plugin. */
export interface TerminalOverviewRowInjected {
  /** Open the terminal tab in one session. */
  readonly open: (sessionId: string) => void
}

/** The row's composed props. */
export type TerminalOverviewRowProps =
  & PropsRuntime<'sidebar.right.overview.nav'>
  & TerminalOverviewRowInjected
  & PropsLocale<'sidebarTerminal'>

/**
 * Render the Terminal row.
 * @param props - the owner's dismiss, the open operation, and copy.
 * @returns the menu row.
 */
export function TerminalOverviewRow({ sessionId, dismiss, open, t }: TerminalOverviewRowProps): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      className={css.row}
      data-overview-row
      data-overview-row-id="terminal"
      onClick={() => { open(sessionId); dismiss() }}
    >
      <IconTerminalOutline16 />
      <span>{t('type.label')}</span>
    </button>
  )
}
