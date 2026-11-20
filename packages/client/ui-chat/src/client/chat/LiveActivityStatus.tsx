import { memo, useEffect, useMemo, useState } from 'react'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { activityItemFromNode, isProcessMember, liveAnswerKey, type ActivityItem } from './activity-groups.ts'
import { liveText } from './activity-labels.ts'
import { formatRunDuration } from './message-chrome.ts'
import { useActivityNodes } from './use-activity-nodes.ts'
import css from './LiveActivityStatus.module.css'

/** How long a Turn runs before the strip adds its clock; shorter Turns keep the bare action. */
export const LIVE_CLOCK_FROM_MS = 15_000

/**
 * Milliseconds since a Turn started, refreshed every second while mounted.
 * @param startTime - the Turn's logged start; null falls back to the mount time.
 * @returns the elapsed time.
 */
export function useTurnElapsedMs(startTime: number | null): number {
  const [mountedAt] = useState(() => Date.now())
  const anchor = startTime ?? mountedAt
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - anchor))
  useEffect(() => {
    const tick = (): void => { setElapsedMs(Math.max(0, Date.now() - anchor)) }
    tick()
    const id = setInterval(tick, 1000)
    return () => { clearInterval(id) }
  }, [anchor])
  return elapsedMs
}

function isActive(item: ActivityItem): boolean {
  return item.status === 'running' || item.status === 'pending'
}

interface LiveActivityStatusProps {
  /** Key of the running Turn's process control, which stays under the user's message. */
  controlKey: string
  startTime: number | null
  useChat: ChatViewSlotProps['useChat']
  t: ChatViewSlotProps['t']
}

/**
 * What the running Turn is doing, at the end of the flow where the reader follows the stream. The Turn's
 * process control keeps its place under the user's message from the first token to the last, so closing the
 * Turn moves nothing; this strip carries the live action instead and disappears with the Turn. It is not a
 * live region: announcing every action change would be noise, and the generic status line still announces once.
 * @param props - the control's key, the Turn start, and the chat selector and locale seats.
 * @returns the strip, or nothing while the control node is not loaded.
 */
export const LiveActivityStatus = memo(function LiveActivityStatus({
  controlKey, startTime, useChat, t,
}: LiveActivityStatusProps) {
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const controlKeys = useMemo(() => [controlKey], [controlKey])
  const [control] = useActivityNodes(nodeStore, controlKeys)
  if (control === undefined || control.kind !== 'turn-process') return null
  return <Strip control={control as ChatNode<'turn-process'>} startTime={startTime} useChat={useChat} t={t} />
})

function Strip({ control, startTime, useChat, t }: Omit<LiveActivityStatusProps, 'controlKey'> & { control: ChatNode<'turn-process'> }) {
  const spec = control.data
  const nodeStore = useChat(snapshot => snapshot.nodes)
  const keys = useChat(snapshot => snapshot.locations.getTurn(spec.turn))
  const nodes = useActivityNodes(nodeStore, keys)
  const active = useMemo(() => {
    const location = control.location
    const range = {
      startSeq: location.kind === 'turn' || location.kind === 'step'
        ? location.turn.start?.seq ?? spec.controlAnchorSeq
        : spec.controlAnchorSeq,
      endSeq: null,
      keepKey: liveAnswerKey(nodes),
    }
    return nodes.filter(member => isProcessMember(member, range)).map(member => activityItemFromNode(member)).findLast(isActive)
  }, [nodes, control.location, spec.controlAnchorSeq])
  const elapsedMs = useTurnElapsedMs(startTime)
  return (
    <div className={css.strip} data-live-activity="" aria-live="off">
      <span className={css.dot} aria-hidden />
      <span className={css.text}>{liveText(t, active)}</span>
      {elapsedMs >= LIVE_CLOCK_FROM_MS && <span className={css.clock}>{formatRunDuration(elapsedMs, t)}</span>}
    </div>
  )
}
