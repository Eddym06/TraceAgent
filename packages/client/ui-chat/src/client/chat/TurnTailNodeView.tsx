import { memo, useState } from 'react'
import type { PropsRenderSlots } from '@eddym06/traceagent-client-ui-slots'
import type { ChatNodeViewProps, TurnTailOwnerProps } from '../contract/slots.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import { TurnTimePanel, TurnUsagePanel } from './TurnUsagePanel.tsx'
import { assistantText } from './turn-assistant.ts'
import { workspaceModeOf } from './workspace-mode.ts'
import { UndoDialog } from './undo-dialog.tsx'
import type { UndoTurnRow } from './undo-dialog.tsx'
import { isUndone, markUndone, useUndoneRevision } from '@eddym06/traceagent-client-ui-conversation/client'
import type { UndoTurnsCall } from '../contract/undo.ts'
import css from './TurnTailNodeView.module.css'

type TurnTailNodeViewProps = ChatNodeViewProps<'turn-tail'>
  & PropsRenderSlots<'conversation.chat.turnTail' | 'conversation.chat.assistant-actions'>

/** Small glyphs for the undo action: a counter-clockwise arrow, and a check once it is done. */
function ActionGlyph({ done }: { done: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {done
        ? <path d="m4.5 10.5 3.5 3.5 7.5-8" />
        : <><path d="M4 8h8a4 4 0 0 1 0 8H8" /><path d="M7 4 3.5 8 7 12" /></>}
    </svg>
  )
}

/** One per-turn action that opens the workspace undo dialog for this turn. */
function UndoTurnAction({
  sessionId, turn, rows, undoTurns, t,
}: {
  sessionId: string
  turn: number
  rows: readonly UndoTurnRow[]
  undoTurns: UndoTurnsCall
  t: ChatNodeViewProps['t']
}) {
  const [open, setOpen] = useState(false)
  // Re-render when an undo in this tab marks the turn, so the footer says so at once.
  useUndoneRevision()
  const undone = isUndone(sessionId, turn)
  return (
    <>
      {undone
        ? (
          <span className={css.undoneLabel}>
            <ActionGlyph done />
            {t('undo.undone')}
          </span>
        )
        : (
          <button
            type="button"
            className={css.undoAction}
            title={t('undo.actionHint')}
            onClick={() => { setOpen(true) }}
          >
            <ActionGlyph done={false} />
            {t('undo.action')}
          </button>
        )}
      {open && (
        <UndoDialog
          sessionId={sessionId}
          turns={rows}
          busy={false}
          undoTurns={undoTurns}
          t={t}
          onClose={() => { setOpen(false) }}
          onUndone={(range) => { markUndone(sessionId, range) }}
        />
      )}
    </>
  )
}

/** Turn-local actions and feature tail over the Location index, independent of Assistant placement. */
export const TurnTailNodeView = memo(function TurnTailNodeView({
  node, sessionId, openFile, forkAt, renderSlot, renderSlotChain, t, useChat, undoTurns,
}: TurnTailNodeViewProps) {
  const data = node.data
  const hasLaterChatNode = useChat(snapshot =>
    snapshot.locations.getTurn(data.turn).at(-1) !== node.key)
  const isLatestTurn = useChat(snapshot => snapshot.timeline.turnOrder.at(-1) === data.turn)
  // Every turn that reported journal coverage, so the dialog can name the suffix.
  const undoRows = useChat((snapshot): readonly UndoTurnRow[] => {
    const rows: UndoTurnRow[] = []
    for (const number of snapshot.timeline.turnOrder) {
      const location = snapshot.timeline.turns.get(number)
      if (location === undefined) continue
      const mode = workspaceModeOf(location)
      if (mode?.kind !== 'in-place' || mode.undo === undefined) continue
      rows.push({ turn: number, ...mode.undo })
    }
    return rows
  })
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  if (turn === undefined) return null
  const closing = data.closing
  const owner: TurnTailOwnerProps = { turn, seq: closing?.finalNode.seq ?? data.seq, openFile }
  const tail = renderSlotChain('conversation.chat.turnTail', owner)
  if (closing === null) return tail === null ? null : <div className={css.root}>{tail}</div>
  const runMs = turn.start === undefined || turn.end === undefined
    ? undefined
    : Math.max(0, turn.end.time - turn.start.time)
  // Interruption-frozen partials carry no messageId, so they address no
  // durable message and contribute no per-message actions.
  const messageId = closing.finalNode.messageId
  const assistantActions = messageId === undefined
    ? null
    : renderSlot('conversation.chat.assistant-actions', { messageId })
  // ChatView passes the session id as optional, so it can be absent at runtime even
  // though the node contract types it as required; the guard keeps that case hidden.
  const optionalSessionId = sessionId as string | undefined
  const undoAction = undoTurns === undefined || optionalSessionId === undefined || undoRows.length === 0
    ? null
    : (
      <UndoTurnAction
        sessionId={optionalSessionId}
        turn={data.turn}
        rows={undoRows.filter(row => row.turn >= data.turn)}
        undoTurns={undoTurns}
        t={t}
      />
    )
  return (
    <div
      className={css.root}
      data-turn-tail={data.turn}
      data-actions-reveal={isLatestTurn ? 'always' : 'hover'}
    >
      {tail}
      <MessageIconActions
        text={assistantText(closing.blocks)}
        time={closing.time}
        clock="end"
        onBranch={() => { forkAt(closing.finalNode.seq) }}
        branchUnavailable={data.branchUnavailable || hasLaterChatNode}
        className={css.actions}
        extraActions={(
          <>
            {undoAction}
            {assistantActions}
          </>
        )}
        usageAction={(
          <>
            {data.tokenUsage !== undefined && <TurnUsagePanel usage={data.tokenUsage} t={t} />}
            {runMs !== undefined && (
              <TurnTimePanel
                runMs={runMs}
                tokensPerSecond={data.tokensPerSecond}
                ttftMs={data.ttftMs}
                t={t}
              />
            )}
          </>
        )}
        t={t}
      />
    </div>
  )
})
