/**
 * Links a chat with its subagents' browsers. In the chat that leads them, a header button names the subagent whose
 * browser is open and enters its chat. In a subagent's own chat it draws nothing and opens the Browser tab when that
 * subagent has a browser, or the recording of one, to show.
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { IconGlobeOutline14 } from '@eddym06/traceagent-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import type {} from '@eddym06/traceagent-client-ui-conversation/client'
import type {} from '@eddym06/traceagent-client-ui-session/client'
import type { SessionId } from '@eddym06/traceagent-session/types'
import css from './SubagentBrowserChip.module.css'

/** Where the Host lists the sessions with an open browser; the same app origin as the viewer. */
export const OPEN_BROWSERS_URL = '/_ta/browser/open'

/** Milliseconds between two reads of that list, which runs only while a subagent works. */
const POLL_MS = 2_000

/** What the chip asks of its plugin. */
export interface SubagentBrowserChipInjected {
  /** Enter a subagent's chat. */
  readonly openChild: (parentSessionId: SessionId, childSessionId: SessionId) => void
  /** Open the Browser tab of the current chat; a no-op after the first call for that session. */
  readonly openOnce: (sessionId: string) => void
}

/** Full props of the chip. */
export type SubagentBrowserChipProps =
  PropsRuntime<'conversation.session.header.actions'> & SubagentBrowserChipInjected & PropsLocale<'sidebarBrowser'>

/** Read a JSON route, or `undefined` when the browser service is absent or the app is offline. */
async function readRoute<T>(url: string): Promise<T | undefined> {
  try {
    const response = await fetch(url)
    return response.ok ? await response.json() as T : undefined
  } catch {
    // The network or the JSON parser failed; the caller shows nothing and the next read tries again.
    return undefined
  }
}

/**
 * Render the button for the first working subagent with an open browser.
 * @param props - session currency, the navigation actions, and the translator.
 * @returns the button, or null when no subagent of this chat is browsing.
 */
export function SubagentBrowserChip({ sessionId, useSessions, openChild, openOnce, t }: SubagentBrowserChipProps): ReactNode {
  const isSubagent = useSessions(state => state.byId[sessionId]?.origin === 'subagent')
  const working = useSessions(state => Object.values(state.byId)
    .filter(row => row.origin === 'subagent' && row.parentId === sessionId && row.running)
    .map(row => row.id)
    .join(' '))
  const [open, setOpen] = useState<readonly string[]>([])

  useEffect(() => {
    if (!isSubagent) return
    let current = true
    void readRoute<{ open?: boolean; ended?: boolean }>(`/_ta/browser/s/${encodeURIComponent(sessionId)}/status`).then((status) => {
      if (current && (status?.open === true || status?.ended === true)) openOnce(sessionId)
    })
    return () => { current = false }
  }, [isSubagent, sessionId])

  useEffect(() => {
    if (working === '') return
    let current = true
    const read = (): void => {
      void readRoute<{ sessions: readonly string[] }>(OPEN_BROWSERS_URL).then((value) => {
        if (current) setOpen(value?.sessions ?? [])
      })
    }
    read()
    const timer = setInterval(read, POLL_MS)
    return () => { current = false; clearInterval(timer) }
  }, [working])

  const browsing = working.split(' ').filter(id => open.includes(id)) as SessionId[]
  const [child] = browsing
  if (child === undefined) return null
  return (
    <button type="button" className={css.chip} title={t('subagent.open')} data-subagent-browser onClick={() => { openChild(sessionId, child) }}>
      <IconGlobeOutline14 size={14} />
      <span>{browsing.length === 1 ? t('subagent.browsing.one') : t('subagent.browsing.other', { count: browsing.length })}</span>
    </button>
  )
}
