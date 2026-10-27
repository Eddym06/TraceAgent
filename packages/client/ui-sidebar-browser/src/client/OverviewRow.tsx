/**
 * The Browser row of the header's Overview menu: opens the agent browser tab
 * in the session the menu was drawn for. The menu styles the `button`, so the
 * row carries only its glyph and label.
 */
import type { ReactNode } from 'react'
import { IconBrowseOutline16 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {} from '@eddym06/traceagent-client-ui-sidebar-right/client'
import type { NS } from './locales.ts'

/** What the row asks of its plugin. */
export interface BrowserOverviewRowInjected {
  /** Open the browser tab in one session. */
  readonly open: (sessionId: SessionId) => void
}

/** The row's composed props. */
export type BrowserOverviewRowProps =
  & PropsRuntime<'sidebar.right.overview.more'>
  & BrowserOverviewRowInjected
  & PropsLocale<typeof NS>

/**
 * Render the Browser row.
 * @param props - the owner's dismiss, the open operation, and copy.
 * @returns the menu row.
 */
export function BrowserOverviewRow({ sessionId, dismiss, open, t }: BrowserOverviewRowProps): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      data-overview-row
      data-overview-row-id="browser"
      onClick={() => { open(sessionId); dismiss() }}
    >
      <IconBrowseOutline16 />
      <span>{t('type.label')}</span>
    </button>
  )
}
