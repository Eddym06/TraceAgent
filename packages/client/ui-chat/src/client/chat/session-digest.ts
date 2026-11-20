import { useCallback, useEffect, useState } from 'react'
import type { ModelPrice } from '../../chat-settings.ts'
import type { TurnTailChatData } from '../contract/chat-nodes.ts'
import type { ChatSnapshot } from '../contract/snapshot.ts'
import { activityItemFromNode, type ActivityItem } from './activity-groups.ts'
import { estimateTurnCostUsd } from './cost.ts'
import { summarizeVerification, type VerificationState } from './verification.ts'

/** How long the tab must stay hidden before an open-Session digest is offered. */
export const SESSION_AWAY_THRESHOLD_MS = 5 * 60_000

/** Per-Session summary of activity that finished while the user was away. */
export interface SessionDigest {
  /** Turn numbers that closed after the user left, ascending. */
  readonly finishedTurns: readonly number[]
  /** Count of distinct file paths edited or created across those Turns. */
  readonly filesChanged: number
  /** Total added lines reported by successful edits/writes across those Turns. */
  readonly linesAdded: number
  /** Total removed lines reported by successful edits/writes across those Turns. */
  readonly linesRemoved: number
  /** Latest non-empty verification state across those Turns, or `'none'`. */
  readonly verification: VerificationState
  /** Count of failed tool calls and terminal turn errors across those Turns. */
  readonly failures: number
  /** Estimated USD cost across those Turns when every usage-bearing Turn is priced. */
  readonly costUsd?: number
}

/**
 * Project a per-Session away digest purely from the client's loaded Chat snapshot.
 * @param snapshot - loaded Chat nodes, location index, and timeline.
 * @param awaySince - epoch ms when the user left.
 * @param pricing - user-configured `modelPricing` table.
 * @returns the digest, or undefined when no Turn finished after `awaySince`.
 */
export function buildSessionDigest(
  snapshot: Pick<ChatSnapshot, 'timeline' | 'locations' | 'nodes'>,
  awaySince: number,
  pricing: Readonly<Record<string, ModelPrice>>,
): SessionDigest | undefined {
  const finishedTurns: number[] = []
  const changedPaths = new Set<string>()
  let linesAdded = 0
  let linesRemoved = 0
  let verification: VerificationState = 'none'
  let failures = 0
  let totalCostUsd = 0
  let usageCount = 0
  let missingPrice = false

  for (const turnNumber of snapshot.timeline.turnOrder) {
    const turn = snapshot.timeline.turns.get(turnNumber)
    if (turn === undefined || turn.status !== 'closed' || turn.end === undefined || turn.end.time <= awaySince) {
      continue
    }
    finishedTurns.push(turnNumber)
    const turnItems: ActivityItem[] = []
    for (const key of snapshot.locations.getTurn(turnNumber)) {
      const node = snapshot.nodes.get(key)
      if (node === undefined) continue
      if (node.kind === 'tool-call') {
        const item = activityItemFromNode(node)
        turnItems.push(item)
        if ((item.kind === 'edit' || item.kind === 'create') && item.status === 'ok' && item.target !== undefined) {
          changedPaths.add(item.target)
          linesAdded += item.linesAdded
          linesRemoved += item.linesRemoved
        }
        if (item.status === 'error') failures += 1
      } else if (node.kind === 'turn-error') {
        failures += 1
      } else if (node.kind === 'turn-tail') {
        const tail = node.data as TurnTailChatData
        if (tail.tokenUsage !== undefined) {
          usageCount += 1
          const cost = estimateTurnCostUsd(tail.tokenUsage, pricing)
          if (cost === undefined) missingPrice = true
          else totalCostUsd += cost
        }
      }
    }
    const turnVerification = summarizeVerification(turnItems)
    if (turnVerification !== 'none') verification = turnVerification
  }

  if (finishedTurns.length === 0) return undefined
  const costUsd = usageCount > 0 && !missingPrice ? totalCostUsd : undefined
  return {
    finishedTurns,
    filesChanged: changedPaths.size,
    linesAdded,
    linesRemoved,
    verification,
    failures,
    ...(costUsd === undefined ? {} : { costUsd }),
  }
}

/**
 * Track when the user returns to the open tab after at least `thresholdMs` hidden.
 * @param thresholdMs - minimum hidden duration before offering a digest.
 * @param now - clock, replaceable in tests.
 * @returns the epoch ms when the user left (once returned) and a dismiss callback.
 */
export function useSessionAwaySince(
  thresholdMs: number = SESSION_AWAY_THRESHOLD_MS,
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
