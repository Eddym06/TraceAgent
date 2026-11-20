import { useCallback, useEffect, useState } from 'react'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import { createSnapshotStore, type ObservableSnapshot } from '@eddym06/traceagent-client-store'
import type { SessionId } from '@eddym06/traceagent-session/types'

/** How long the tab must stay hidden before a digest is offered. */
export const AWAY_THRESHOLD_MS = 5 * 60_000

/** Most finished Sessions the digest names; the count still covers all of them. */
export const DIGEST_LISTED_SESSIONS = 3

/** What changed in the Session list while the user was away. */
export interface AwayDigest {
  /** Sessions with activity after the user left that are no longer running, newest first. */
  readonly finished: readonly { readonly id: string; readonly title: string }[]
  /** Total finished Sessions, including those past {@link DIGEST_LISTED_SESSIONS}. */
  readonly finishedCount: number
  /** Sessions that are running now. */
  readonly running: number
}

/** Shared coordination state between the shell-level and Session-level away digests. */
export interface AwayDigestCoordinatorState {
  /** Session whose own digest card currently owns the return summary, or undefined. */
  readonly activeSessionId: SessionId | undefined
  /** Monotonic counter incremented when a Session digest dismisses the return summary. */
  readonly dismissSeq: number
}

/** Context service letting a Session view suppress and dismiss the enclosing shell's away digest. */
export interface AwayDigestCoordinator {
  /** Observable coordination state consumed by the Conversation shell. */
  readonly state: ObservableSnapshot<AwayDigestCoordinatorState>
  /**
   * Mark or clear whether `sessionId` currently displays its own Session digest card.
   * @param sessionId - Session reporting digest visibility.
   * @param active - true while the Session digest card is visible for `sessionId`.
   */
  setSessionDigestActive(sessionId: SessionId, active: boolean): void
  /** Dismiss the shell-level away digest together with the open Session's digest. */
  dismiss(): void
}

declare module '@eddym06/cordis' {
  interface Context {
    /** Optional away-digest coordinator provided by the Conversation shell. */
    awayDigestCoordinator: AwayDigestCoordinator
  }
}

/**
 * Create the cross-plugin coordinator that keeps at most one away digest card visible.
 * @returns coordinator state and actions shared between ConversationRoot and Session views.
 */
export function createAwayDigestCoordinator(): AwayDigestCoordinator {
  const store = createSnapshotStore<AwayDigestCoordinatorState>({
    activeSessionId: undefined,
    dismissSeq: 0,
  })
  return {
    state: store,
    setSessionDigestActive(sessionId, active) {
      const current = store.getSnapshot()
      if (active) {
        if (current.activeSessionId !== sessionId) {
          store.set({ ...current, activeSessionId: sessionId })
        }
        return
      }
      if (current.activeSessionId === sessionId) {
        store.set({ ...current, activeSessionId: undefined })
      }
    },
    dismiss() {
      const current = store.getSnapshot()
      store.set({ activeSessionId: undefined, dismissSeq: current.dismissSeq + 1 })
    },
  }
}

/**
 * Summarize the Session list since the user left.
 * @param state - the Session list: host rows only, so subagent rows never count.
 * @param awaySince - epoch ms when the user left.
 * @param excludeSessionId - optional open Session id omitted from the cross-Session summary.
 * @returns the digest, or undefined when no Session finished or runs.
 */
export function buildAwayDigest(
  state: Pick<SessionListState, 'ids' | 'byId'>,
  awaySince: number,
  excludeSessionId?: string,
): AwayDigest | undefined {
  const finished: { id: string; title: string; updatedAt: number }[] = []
  let running = 0
  for (const id of state.ids) {
    if (id === excludeSessionId) continue
    const session = state.byId[id]
    if (session === undefined || session.blank) continue
    if (session.running) running += 1
    else if (session.updatedAt > awaySince) finished.push({ id, title: session.displayTitle, updatedAt: session.updatedAt })
  }
  if (finished.length === 0 && running === 0) return undefined
  finished.sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    finished: finished.slice(0, DIGEST_LISTED_SESSIONS).map(({ id, title }) => ({ id, title })),
    finishedCount: finished.length,
    running,
  }
}

/**
 * Track when the user comes back after being away.
 * @param thresholdMs - minimum hidden time that counts as away.
 * @param now - clock, replaceable in tests.
 * @returns the epoch ms the user left (set when they return after the threshold) and a dismiss callback.
 */
export function useAwaySince(
  thresholdMs: number = AWAY_THRESHOLD_MS,
  now: () => number = Date.now,
): { readonly awaySince: number | undefined; readonly dismiss: () => void } {
  const [awaySince, setAwaySince] = useState<number | undefined>()
  useEffect(() => {
    let hiddenAt: number | undefined = document.visibilityState === 'hidden' ? now() : undefined
    const onChange = (): void => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = now()
        return
      }
      if (hiddenAt !== undefined && now() - hiddenAt >= thresholdMs) setAwaySince(hiddenAt)
      hiddenAt = undefined
    }
    document.addEventListener('visibilitychange', onChange)
    return () => { document.removeEventListener('visibilitychange', onChange) }
  }, [thresholdMs, now])
  const dismiss = useCallback(() => { setAwaySince(undefined) }, [])
  return { awaySince, dismiss }
}
