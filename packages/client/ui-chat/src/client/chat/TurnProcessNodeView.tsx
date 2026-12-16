import { memo, useRef } from 'react'
import { GLYPH_ASPECT, IconChevronDownOutline14, TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { formatTurnDate } from './message-chrome.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import css from './TurnProcessNodeView.module.css'
import { useNearScrollport } from './near-scrollport.ts'

/** Width of the header glyph, in px. */
const GLYPH_SIZE = 30

/** The header at the top of a Turn: the TraceAgent glyph and the date. Opening it unfolds every step downward. */
export const TurnProcessNodeView = memo(function TurnProcessNodeView({
  node, turnProcess, t,
}: ChatNodeViewProps<'turn-process'>) {
  if (turnProcess === undefined) throw new Error('turn-process node requires Turn process owner state')
  const rootRef = useRef<HTMLButtonElement>(null)
  const near = useNearScrollport(rootRef, turnProcess.foldable)
  if (!turnProcess.foldable) return null
  const spec = node.data
  const turn = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn : undefined
  const time = turn?.start?.time ?? turn?.end?.time
  const open = turnProcess.open
  return (
    <button
      ref={rootRef}
      type="button"
      className={css.root}
      data-open={open || undefined}
      data-turn-process={spec.turn}
      data-turn-process-messages={spec.messageCount}
      data-turn-process-tool-calls={spec.toolCallCount}
      data-turn-process-subagents={spec.subagentCount}
      aria-expanded={open}
      title={t('activity.trace.toggle')}
      onClick={(event) => {
        event.currentTarget.focus()
        pinDuringLayout(event.currentTarget)
        turnProcess.setOpen(!open)
      }}
    >
      {/* The beam glyph is about 150 SVG nodes. Headers far from the scrollport show an
          empty box of the same size, so a long history does not carry thousands of them. */}
      {near
        ? <TraceGlyph className={css.spark} mode="beam" size={GLYPH_SIZE} />
        : <span className={css.spark} style={{ width: GLYPH_SIZE, height: GLYPH_SIZE * GLYPH_ASPECT }} data-glyph-placeholder="" />}
      <span className={css.label}>{time === undefined ? t('activity.trace.toggle') : formatTurnDate(time, t)}</span>
      <IconChevronDownOutline14 className={css.chevron} />
    </button>
  )
})
