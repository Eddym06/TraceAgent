import { useEffect, useRef, useState } from 'react'
import type { LiveKind } from './activity-labels.ts'

/** Values waiting their turn on screen; older ones are dropped so the display never lags far behind. */
const MAX_WAITING = 3

/** How long a value stays on screen, and how repeats of the same step behave. */
export interface DwellOptions<T> {
  /** Whether two values are the same step: a repeat extends the shown one instead of queueing behind it. */
  readonly same?: (previous: T, next: T) => boolean
  /** Longest time one step stays shown through repeats while another step waits; unbounded when omitted. */
  readonly maxMs?: number
}

/**
 * Show each value for at least its hold time before the next one replaces it, in order, so fast changes stay readable.
 * @param value - the latest value.
 * @param minMs - the shortest time a value stays shown, or a function giving it per value.
 * @param active - whether to hold; when false the latest value shows at once and nothing waits.
 * @param options - how repeats of the same step extend the shown value.
 * @returns the value to show.
 */
export function useDwell<T>(
  value: T,
  minMs: number | ((value: T) => number),
  active: boolean,
  options: DwellOptions<T> = {},
): T {
  const [shown, setShown] = useState(value)
  const waiting = useRef<T[]>([])
  const latest = useRef(value)
  const since = useRef(Date.now())
  const until = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const config = useRef({ minMs, options })
  config.current = { minMs, options }
  const holdOf = (next: T): number => {
    const hold = config.current.minMs
    return typeof hold === 'function' ? hold(next) : hold
  }
  if (until.current === 0) until.current = since.current + holdOf(value)

  useEffect(() => () => { clearTimeout(timer.current) }, [])

  useEffect(() => {
    if (!active) {
      clearTimeout(timer.current)
      timer.current = undefined
      waiting.current = []
      latest.current = value
      setShown(value)
      return
    }
    if (Object.is(latest.current, value)) return
    const previous = latest.current
    latest.current = value
    const { same, maxMs = Number.POSITIVE_INFINITY } = config.current.options
    if (same?.(previous, value) === true) {
      if (waiting.current.length > 0) {
        waiting.current = [...waiting.current.slice(0, -1), value]
      } else {
        // A repeat of the step on screen keeps it there a little longer, never past maxMs.
        until.current = Math.min(since.current + maxMs, Math.max(until.current, Date.now() + holdOf(value)))
        setShown(value)
      }
      return
    }
    waiting.current = [...waiting.current, value].slice(-MAX_WAITING)
    const advance = (): void => {
      const [next, ...rest] = waiting.current
      waiting.current = rest
      timer.current = undefined
      setShown(next as T)
      since.current = Date.now()
      until.current = since.current + holdOf(next as T)
      if (rest.length > 0) timer.current = setTimeout(advance, holdOf(next as T))
    }
    if (timer.current === undefined) timer.current = setTimeout(advance, Math.max(0, until.current - Date.now()))
  }, [value, active])

  return active ? shown : value
}

/** A pill label with the kind of action it names. */
export interface LivePair {
  readonly label: string
  readonly kind: LiveKind
}

/** Thinking and generic work run long, so they keep the short hold the pill always had. */
const LONG_RUNNING_HOLD_MS = 800
/** A terminal command may be a one-second edit, so it only holds a little. */
const TERMINAL_HOLD_MS = 1000
/** Every other action is quick and must stay on screen long enough to read. */
const QUICK_ACTION_HOLD_MS = 2000
/** A run of the same quick action never stays longer than this while another action waits. */
export const LIVE_REPEAT_MAX_MS = 5000

/**
 * How long the live pill keeps one action on screen.
 * @param pair - the label and kind about to be shown.
 * @returns the hold in milliseconds.
 */
export function liveHoldMs(pair: LivePair): number {
  switch (pair.kind) {
    case 'reasoning': case 'tool': case 'other': return LONG_RUNNING_HOLD_MS
    case 'command': case 'test': return TERMINAL_HOLD_MS
    default: return QUICK_ACTION_HOLD_MS
  }
}

const SAME_KIND = (previous: LivePair, next: LivePair): boolean => previous.kind === next.kind

/**
 * The live pill's action, paced so a human can read it even when the tools run far ahead.
 * Quick actions stay at least two seconds; a repeated action stays at most five before the next action takes over,
 * and with no next action it stays until one appears.
 * @param pair - the latest action label and kind.
 * @param active - whether the Turn is running; otherwise the latest pair shows at once.
 * @returns the pair to show.
 */
export function useLiveDwell(pair: LivePair, active: boolean): LivePair {
  return useDwell(pair, liveHoldMs, active, { same: SAME_KIND, maxMs: LIVE_REPEAT_MAX_MS })
}
