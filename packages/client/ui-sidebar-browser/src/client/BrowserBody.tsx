/**
 * The Browser tab's body: an iframe onto the session's live viewer page.
 *
 * The viewer (`/_ta/browser/s/<sessionId>/viewer`, served by `tool-browser`) mirrors the agent's page with
 * rrweb and owns its own tabs, address bar, timeline, and replay. This body only frames it and keeps its
 * theme in step: the initial theme rides the URL, and later changes arrive as a `ta-theme` message so the
 * frame is never reloaded.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@eddym06/traceagent-client-ui-slots'
import css from './BrowserBody.module.css'

/** The two schemes the viewer page styles itself for. */
export type BrowserTheme = 'dark' | 'light'

/** Injected theme face: the resolved scheme now, and a subscription to its changes. */
export interface BrowserThemeFace {
  /** @returns the resolved scheme. */
  current(): BrowserTheme
  /**
   * @param listener - called with the new scheme on every change.
   * @returns the unsubscribe function.
   */
  subscribe(listener: (theme: BrowserTheme) => void): () => void
}

/** The body's composed props: the tab it draws and its copy. */
export type BrowserBodyProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'sidebarBrowser'>

/**
 * The viewer URL for one session.
 * @param sessionId - the session whose browser to mirror.
 * @param theme - the scheme the page starts in.
 * @returns a same-origin path.
 */
export function viewerUrl(sessionId: string, theme: BrowserTheme): string {
  return `/_ta/browser/s/${encodeURIComponent(sessionId)}/viewer?theme=${theme}`
}

/**
 * Bind the body to a theme face.
 * @param theme - the resolved scheme and its change subscription.
 * @returns the body component: it frames the session's live browser viewer.
 */
export function createBrowserBody(theme: BrowserThemeFace): (props: BrowserBodyProps) => ReactNode {
  return function BrowserBody({ sessionId, t }: BrowserBodyProps): ReactNode {
    const [scheme, setScheme] = useState<BrowserTheme>(() => theme.current())
    const frame = useRef<HTMLIFrameElement>(null)
    // The URL keeps the scheme the frame was first drawn with; later changes are messages.
    const initial = useRef(scheme)
    const src = useMemo(() => viewerUrl(sessionId, initial.current), [sessionId])
    const sendTheme = useCallback(() => {
      frame.current?.contentWindow?.postMessage({ type: 'ta-theme', theme: scheme }, window.location.origin)
    }, [scheme])
    useEffect(() => theme.subscribe(setScheme), [])
    useEffect(sendTheme, [sendTheme])
    return (
      <div className={css.root}>
        <iframe
          key={sessionId}
          ref={frame}
          className={css.frame}
          src={src}
          title={t('body.frame')}
          sandbox="allow-scripts allow-same-origin"
          onLoad={sendTheme}
        />
      </div>
    )
  }
}
