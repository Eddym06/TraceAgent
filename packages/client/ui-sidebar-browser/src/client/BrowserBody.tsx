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
import type { LinkRequests } from './link-requests.ts'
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

/** Element summary and user comment sent from the viewer's element selector. */
export interface ElementComment {
  readonly url: string
  readonly comment: string
  readonly element: {
    readonly tag: string
    readonly id?: string
    readonly selector: string
    readonly text?: string
    readonly html?: string
  }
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
 * @param links - addresses the user asked to see in the agent browser.
 * @param onElementComment - optional handler delivering a picked-element comment to the session's agent.
 * @returns the body component: it frames the session's live browser viewer.
 */
export function createBrowserBody(
  theme: BrowserThemeFace,
  links: LinkRequests,
  onElementComment?: (sessionId: string, payload: ElementComment) => void,
): (props: BrowserBodyProps) => ReactNode {
  return function BrowserBody({ sessionId, t }: BrowserBodyProps): ReactNode {
    const [scheme, setScheme] = useState<BrowserTheme>(() => theme.current())
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
    const [attempt, setAttempt] = useState(0)
    const frame = useRef<HTMLIFrameElement>(null)
    // The URL keeps the scheme the frame was first drawn with; later changes are messages.
    const initial = useRef(scheme)
    const src = useMemo(() => viewerUrl(sessionId, initial.current), [sessionId])
    const sendTheme = useCallback(() => {
      frame.current?.contentWindow?.postMessage({ type: 'ta-theme', theme: scheme }, window.location.origin)
    }, [scheme])
    useEffect(() => {
      window.dispatchEvent(new CustomEvent('traceagent:sidebar-left:collapse'))
    }, [sessionId])
    useEffect(() => theme.subscribe(setScheme), [])
    useEffect(sendTheme, [sendTheme])
    // Hand a waiting address to the viewer once its page can listen, and each new one after that.
    const loaded = useRef(false)
    useEffect(() => {
      loaded.current = false
      setStatus('loading')
      const timer = window.setTimeout(() => {
        if (!loaded.current) setStatus('error')
      }, 15_000)
      return () => { window.clearTimeout(timer) }
    }, [sessionId, attempt])
    const sendLink = useCallback(() => {
      const request = links.pending()
      const target = frame.current?.contentWindow
      if (request === undefined || !loaded.current || target == null) return
      links.take(request.seq)
      target.postMessage({ type: 'ta-open', url: request.url }, window.location.origin)
    }, [])
    useEffect(() => links.subscribe(sendLink), [sendLink])
    useEffect(() => {
      const onMessage = (event: MessageEvent<unknown>): void => {
        if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return
        const data = event.data as { type?: unknown; url?: unknown; comment?: unknown; element?: unknown } | null
        // `ta-open-failed`: the agent browser refused an address the user asked for. `ta-open-external`: the user
        // pressed "Open in your browser" on the viewer. Both hand an http(s) address to the user's own browser.
        if ((data?.type === 'ta-open-failed' || data?.type === 'ta-open-external') && typeof data.url === 'string') {
          if (/^https?:\/\//i.test(data.url)) window.open(data.url, '_blank', 'noopener,noreferrer')
          return
        }
        if (
          data?.type === 'ta-element-comment'
          && typeof data.comment === 'string'
          && typeof data.element === 'object'
          && data.element !== null
        ) {
          onElementComment?.(sessionId, {
            url: typeof data.url === 'string' ? data.url : '',
            comment: data.comment,
            element: data.element as ElementComment['element'],
          })
        }
      }
      window.addEventListener('message', onMessage)
      return () => { window.removeEventListener('message', onMessage) }
    }, [sessionId])
    return (
      <div className={css.root}>
        <iframe
          key={`${sessionId}:${String(attempt)}`}
          ref={frame}
          className={css.frame}
          src={src}
          title={t('body.frame')}
          sandbox="allow-scripts allow-same-origin"
          onLoad={() => { loaded.current = true; setStatus('ready'); sendTheme(); sendLink() }}
          onError={() => { loaded.current = false; setStatus('error') }}
        />
        {status !== 'ready' && (
          <div className={css.overlay} role={status === 'error' ? 'alert' : 'status'}>
            <span>{t(status === 'error' ? 'body.error' : 'body.loading')}</span>
            {status === 'error' && (
              <button
                type="button"
                className={css.retry}
                onClick={() => { setAttempt(n => n + 1) }}
              >
                {t('body.retry')}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }
}
