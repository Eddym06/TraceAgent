import { useEffect, useRef, useState } from 'react'

/** Values waiting their turn on screen; older ones are dropped so the display never lags far behind. */
const MAX_WAITING = 3

/**
 * Show each value for at least `minMs` before the next one replaces it, in order, so fast changes stay readable.
 * @param value - the latest value.
 * @param minMs - the shortest time a value stays shown.
 * @param active - whether to hold; when false the latest value shows at once and nothing waits.
 * @returns the value to show.
 */
export function useDwell<T>(value: T, minMs: number, active: boolean): T {
  const [shown, setShown] = useState(value)
  const waiting = useRef<T[]>([])
  const latest = useRef(value)
  const since = useRef(Date.now())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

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
    latest.current = value
    waiting.current = [...waiting.current, value].slice(-MAX_WAITING)
    const advance = (): void => {
      const [next, ...rest] = waiting.current
      waiting.current = rest
      timer.current = undefined
      setShown(next as T)
      since.current = Date.now()
      if (rest.length > 0) timer.current = setTimeout(advance, minMs)
    }
    if (timer.current === undefined) timer.current = setTimeout(advance, Math.max(0, since.current + minMs - Date.now()))
  }, [value, minMs, active])

  return active ? shown : value
}
