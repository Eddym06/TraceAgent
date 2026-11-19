import { useCallback, useEffect, useState } from 'react'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'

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

/**
 * Summarize the Session list since the user left.
 * @param state - the Session list: host rows only, so subagent rows never count.
 * @param awaySince - epoch ms when the user left.
 * @returns the digest, or undefined when no Session finished or runs.
 */
export function buildAwayDigest(
  state: Pick<SessionListState, 'ids' | 'byId'>,
  awaySince: number,
): AwayDigest | undefined {
  const finished: { id: string; title: string; updatedAt: number }[] = []
  let running = 0
  for (const id of state.ids) {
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
