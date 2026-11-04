import { useEffect, useState } from 'react'

const SECOND_MS = 1000
const HOUR_MS = 3_600_000

/**
 * Elapsed time as `m:ss`, or `h:mm:ss` from one hour.
 * @param ms - elapsed milliseconds; a negative value counts as zero.
 * @returns the clock text.
 */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / SECOND_MS)
  const seconds = String(total % 60).padStart(2, '0')
  const minutes = Math.floor(total / 60) % 60
  if (ms >= HOUR_MS) return `${String(Math.floor(total / 3600))}:${String(minutes).padStart(2, '0')}:${seconds}`
  return `${String(minutes)}:${seconds}`
}

/**
 * Milliseconds since `startedAt`, refreshed every second until `endedAt` fixes it.
 * @param startedAt - epoch ms the work began; absent while unknown.
 * @param endedAt - epoch ms the work ended; absent while it still runs.
 * @returns the elapsed milliseconds, or `undefined` when the start is unknown.
 */
export function useElapsed(startedAt: number | undefined, endedAt: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  const running = startedAt !== undefined && endedAt === undefined
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, SECOND_MS)
    return () => { clearInterval(timer) }
  }, [running])
  if (startedAt === undefined) return undefined
  return (endedAt ?? now) - startedAt
}
