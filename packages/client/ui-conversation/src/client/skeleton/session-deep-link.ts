import { useEffect, useRef } from 'react'
import type { SessionId } from '@eddym06/traceagent-session/types'

/** Parsed Session and optional Turn target from a location hash. */
export interface SessionDeepLink {
  readonly sessionId: string
  readonly turn?: number
}

/**
 * Parse `#/s/<id>` or `#/s/<id>/t/<n>` from a location hash.
 * @param hash - `location.hash`, e.g. `#/s/session-1` or `#/s/session-1/t/3`.
 * @returns the decoded link, or undefined when the hash is not a valid Session link.
 */
export function parseSessionDeepLink(hash: string): SessionDeepLink | undefined {
  const match = /^#\/s\/([^/]+)(?:\/t\/([^/]+))?\/?$/.exec(hash)
  if (match?.[1] === undefined) return undefined
  let sessionId: string
  try {
    sessionId = decodeURIComponent(match[1])
  } catch {
    // A malformed percent escape cannot name a Session; the link is ignored like any unknown hash.
    return undefined
  }
  if (sessionId === '') return undefined
  if (match[2] === undefined) return { sessionId }
  if (!/^\d+$/.test(match[2])) return undefined
  const turn = Number(match[2])
  if (!Number.isSafeInteger(turn)) return undefined
  return { sessionId, turn }
}

/**
 * Read a Session id from a location hash.
 * @param hash - `location.hash`, e.g. `#/s/session-1`.
 * @returns the decoded id, or undefined when the hash is not a Session link.
 */
export function parseSessionHash(hash: string): string | undefined {
  return parseSessionDeepLink(hash)?.sessionId
}

/**
 * Build the location hash that opens a Session or a specific Turn within it.
 * @param sessionId - the Session to link.
 * @param turn - optional Turn number to scroll to.
 * @returns e.g. `#/s/session-1` or `#/s/session-1/t/3`.
 */
export function sessionHash(sessionId: string, turn?: number): string {
  const base = `#/s/${encodeURIComponent(sessionId)}`
  return turn === undefined ? base : `${base}/t/${turn}`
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
 * Hash already resolved or published by the mounted deep-link owner in this runtime.
 * Prevents `SessionMaybeEntry` remounts across session switches from re-reading the
 * previous session's hash as a fresh deep-link request.
 */
let activeLinkHash: string | undefined
let mountedOwners = 0

/**
 * The link a newly mounted owner still has to open. The open view rewrites the Turn suffix of the hash it was
 * given, so a hash naming the already published Session is that same link, not a new request.
 */
function unresolvedLink(hash: string): SessionDeepLink | undefined {
  const link = parseSessionDeepLink(hash)
  if (link === undefined) return undefined
  return activeLinkHash !== undefined && parseSessionHash(activeLinkHash) === link.sessionId ? undefined : link
}

/**
 * Keep the URL hash and the open Session in step: opening a Session writes `#/s/<id>` without adding a history
 * entry, and a hash that names a known Session (on load or later) opens it. A hash naming an unknown Session is
 * dropped once the Session list has loaded, and never overwritten before that, so a pasted link survives the
 * start-up order. An existing `/t/<n>` suffix for the open Session is preserved until another Session opens.
 * @param source - the open Session, the list lookup and the navigation callback.
 */
export function useSessionDeepLink(source: SessionDeepLinkSource): void {
  const { sessionId, knows, loaded, blank, openSession } = source
  const target = useRef<SessionDeepLink | undefined>(unresolvedLink(window.location.hash))
  const latest = useRef(source)
  latest.current = source

  useEffect(() => {
    mountedOwners += 1
    return () => {
      mountedOwners -= 1
      queueMicrotask(() => {
        if (mountedOwners === 0) activeLinkHash = undefined
      })
    }
  }, [])

  // Resolve the requested Session when the list can answer.
  useEffect(() => {
    const wanted = target.current
    if (wanted === undefined) return
    if (wanted.sessionId === sessionId) {
      activeLinkHash = window.location.hash
      target.current = undefined
      return
    }
    if (knows(wanted.sessionId)) {
      activeLinkHash = window.location.hash
      if (wanted.turn === undefined) target.current = undefined
      openSession(wanted.sessionId as SessionId)
    } else if (loaded) {
      target.current = undefined
    }
  }, [sessionId, knows, loaded, openSession])

  // Follow later hash edits (a pasted link, Back/Forward).
  useEffect(() => {
    const onHashChange = (): void => {
      const wanted = parseSessionDeepLink(window.location.hash)
      if (wanted === undefined || wanted.sessionId === latest.current.sessionId) return
      if (latest.current.knows(wanted.sessionId)) {
        activeLinkHash = window.location.hash
        if (wanted.turn !== undefined) target.current = wanted
        latest.current.openSession(wanted.sessionId as SessionId)
      } else {
        target.current = wanted
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => { window.removeEventListener('hashchange', onHashChange) }
  }, [])

  // Publish the open Session, or clear a stale session hash when switching to a blank/empty Session.
  useEffect(() => {
    if (target.current !== undefined) return
    if (sessionId === undefined || blank) {
      if (parseSessionDeepLink(window.location.hash) !== undefined) {
        activeLinkHash = undefined
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
      }
      return
    }
    const current = parseSessionDeepLink(window.location.hash)
    if (current?.sessionId === sessionId) {
      activeLinkHash = window.location.hash
      return
    }
    const hash = sessionHash(sessionId)
    activeLinkHash = hash
    if (window.location.hash === hash) return
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
  }, [sessionId, blank])
}
