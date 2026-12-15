import { memo } from 'react'
import { IconChevronDownOutline14, TraceGlyph } from '@eddym06/traceagent-client-ui-primitives'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { formatTurnDate } from './message-chrome.ts'
import { pinDuringLayout } from './pin-scroll.ts'
import css from './TurnProcessNodeView.module.css'

/** The header at the top of a Turn: the TraceAgent glyph and the date. Opening it unfolds every step downward. */
export const TurnProcessNodeView = memo(function TurnProcessNodeView({
  node, turnProcess, t,
}: ChatNodeViewProps<'turn-process'>) {
  if (turnProcess === undefined) throw new Error('turn-process node requires Turn process owner state')
  if (!turnProcess.foldable) return null
  const spec = node.data
  const turn = node.location.kind === 'turn' || node.location.kind === 'step' ? node.location.turn : undefined
  const time = turn?.start?.time ?? turn?.end?.time
  const open = turnProcess.open
  return (
    <button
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
      <TraceGlyph className={css.spark} mode="beam" size={30} />
      <span className={css.label}>{time === undefined ? t('activity.trace.toggle') : formatTurnDate(time, t)}</span>
      <IconChevronDownOutline14 className={css.chevron} />
    </button>
  )
})
