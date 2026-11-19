import { useEffect, useRef } from 'react'
import type { SessionId } from '@eddym06/traceagent-session/types'

/**
 * Read a Session id from a location hash.
 * @param hash - `location.hash`, e.g. `#/s/session-1`.
 * @returns the decoded id, or undefined when the hash is not a Session link.
 */
export function parseSessionHash(hash: string): string | undefined {
  const match = /^#\/s\/([^/]+)\/?$/.exec(hash)
  if (match?.[1] === undefined) return undefined
  try {
    return decodeURIComponent(match[1])
  } catch {
    // A malformed percent escape cannot name a Session; the link is ignored like any unknown hash.
    return undefined
  }
}

/**
 * Build the location hash that opens a Session.
 * @param sessionId - the Session to link.
 * @returns e.g. `#/s/session-1`.
 */
export function sessionHash(sessionId: string): string {
  return `#/s/${encodeURIComponent(sessionId)}`
}

/** What the deep link needs from the Conversation shell. */
export interface SessionDeepLinkSource {
  /** The Session on screen, if any. */
  readonly sessionId: string | undefined
  /** Whether the Session list knows this id. */
  readonly knows: (id: string) => boolean
  /** Whether the Session list has loaded any Session yet. */
  readonly loaded: boolean
  /** Whether the open Session is blank (an unsent draft, not worth a link). */
  readonly blank: boolean
  readonly openSession: (id: SessionId) => void
}

/**
 * Keep the URL hash and the open Session in step: opening a Session writes `#/s/<id>` without adding a history
 * entry, and a hash that names a known Session (on load or later) opens it. A hash naming an unknown Session is
 * dropped once the Session list has loaded, and never overwritten before that, so a pasted link survives the
 * start-up order.
 * @param source - the open Session, the list lookup and the navigation callback.
 */
export function useSessionDeepLink(source: SessionDeepLinkSource): void {
  const { sessionId, knows, loaded, blank, openSession } = source
  const target = useRef<string | undefined>(parseSessionHash(window.location.hash))
  const latest = useRef(source)
  latest.current = source

  // Resolve the requested Session when the list can answer.
  useEffect(() => {
    const wanted = target.current
    if (wanted === undefined) return
    if (wanted === sessionId) { target.current = undefined; return }
    if (knows(wanted)) {
      target.current = undefined
      openSession(wanted as SessionId)
    } else if (loaded) {
      target.current = undefined
    }
  }, [sessionId, knows, loaded, openSession])

  // Follow later hash edits (a pasted link, Back/Forward).
  useEffect(() => {
    const onHashChange = (): void => {
      const wanted = parseSessionHash(window.location.hash)
      if (wanted === undefined || wanted === latest.current.sessionId) return
      if (latest.current.knows(wanted)) latest.current.openSession(wanted as SessionId)
      else target.current = wanted
    }
    window.addEventListener('hashchange', onHashChange)
    return () => { window.removeEventListener('hashchange', onHashChange) }
  }, [])

  // Publish the open Session, unless a requested one is still waiting for the list.
  useEffect(() => {
    if (sessionId === undefined || blank || target.current !== undefined) return
    const hash = sessionHash(sessionId)
    if (window.location.hash === hash) return
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
  }, [sessionId, blank])
}
