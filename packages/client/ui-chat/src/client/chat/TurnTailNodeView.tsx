import { memo, useEffect, useState } from 'react'
import type { PropsRenderSlots } from '@eddym06/traceagent-client-ui-slots'
import type { ChatNodeViewProps, TurnTailOwnerProps } from '../contract/slots.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import { TurnTimePanel, TurnUsagePanel } from './TurnUsagePanel.tsx'
import { assistantText } from './turn-assistant.ts'
import { undoRowsOf } from './undo-rows.ts'
import { UndoDialog } from './undo-dialog.tsx'
import type { UndoTurnRow } from './undo-dialog.tsx'
import { isUndone, markUndone, useUndoneRevision } from './undo-state.ts'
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
  sessionId, turn, latest, rows, undoTurns, emptyUndoTurns, t,
}: {
  sessionId: string
  turn: number
  /** Latest finished turn; the journal's answer is read again when it moves. */
  latest: number
  rows: readonly UndoTurnRow[]
  undoTurns: UndoTurnsCall
  emptyUndoTurns: ChatNodeViewProps['emptyUndoTurns']
  t: ChatNodeViewProps['t']
}) {
  const [open, setOpen] = useState(false)
  // A turn that recorded no file has nothing to give back; offering it only opens an empty dialog.
  const [nothing, setNothing] = useState(false)
  useEffect(() => {
    if (emptyUndoTurns === undefined) return
    const alive = { current: true }
    void emptyUndoTurns(latest).then((turns) => { if (alive.current) setNothing(turns.has(turn)) })
    return () => { alive.current = false }
  }, [emptyUndoTurns, latest, turn])
  // Re-render when an undo in this tab marks the turn, so the footer says so at once.
  useUndoneRevision()
  const undone = isUndone(sessionId, turn)
  if (!undone && nothing) return null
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
  node, sessionId, openFile, forkAt, renderSlot, renderSlotChain, t, useChat, undoTurns, emptyUndoTurns,
}: TurnTailNodeViewProps) {
  const data = node.data
  const hasLaterChatNode = useChat(snapshot =>
    snapshot.locations.getTurn(data.turn).at(-1) !== node.key)
  const isLatestTurn = useChat(snapshot => snapshot.timeline.turnOrder.at(-1) === data.turn)
  // Every turn that reported journal coverage, so the dialog can name the suffix.
  const undoRows = useChat(undoRowsOf)
  // A running turn is not sealed, so only finished ones may refresh what the journal says is empty.
  const latestEnded = useChat(snapshot =>
    snapshot.timeline.turnOrder.findLast(turn => snapshot.timeline.turns.get(turn)?.end !== undefined) ?? data.turn)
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
        latest={latestEnded}
        rows={undoRows.filter(row => row.turn >= data.turn)}
        undoTurns={undoTurns}
        emptyUndoTurns={emptyUndoTurns}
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
