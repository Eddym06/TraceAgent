/** Which waiting question the open conversation shows. */
import type { SessionId } from '@eddym06/traceagent-session/types'
import type {
  SessionPendingInteraction, SessionPendingInteractionSnapshot,
} from '@eddym06/traceagent-client-ui-session/client'

interface LineageEntry {
  readonly parentId?: SessionId
  readonly origin?: 'subagent'
}

/**
 * The question the open conversation shows: its own, else the first one waiting
 * in a subagent it started, directly or through other subagents. A subagent's
 * conversation is absent from the sidebar, so its question would otherwise wait
 * unseen.
 * @param sessionId - the open conversation.
 * @param pending - every waiting question by Session.
 * @param byId - Session summaries carrying parent links.
 * @returns the question to show, or undefined.
 */
export function shownInteraction(
  sessionId: SessionId | undefined,
  pending: SessionPendingInteractionSnapshot,
  byId: Readonly<Record<SessionId, LineageEntry>>,
): SessionPendingInteraction | undefined {
  if (sessionId === undefined) return undefined
  const own = pending.get(sessionId)
  if (own !== undefined) return own
  for (const [owner, interaction] of pending) {
    const seen = new Set<SessionId>()
    let current: SessionId | undefined = owner
    while (current !== undefined && byId[current]?.origin === 'subagent' && !seen.has(current)) {
      seen.add(current)
      current = byId[current]?.parentId
      if (current === sessionId) return interaction
    }
  }
  return undefined
}
