import { useState } from 'react'
import type { SessionUndoTimelineValue } from '@eddym06/traceagent-api-session-controller/types'
import type { TrajectoryCheckpointState } from './trajectory-contract.ts'
import type { TrajectoryTranslate } from './locales.ts'
import css from './CheckpointTree.module.css'

/** What a listed row represents: the workspace now, an older state, or a turn an undo consumed. */
type RowState = 'current' | 'older' | 'undone'

interface CheckpointTreeProps {
  checkpoints: readonly TrajectoryCheckpointState[]
  /** Fork and rewind to before the given turn. Returns the new session id. */
  rewindAt: (turn: number) => Promise<void>
  /** Journal timeline: the turns an undo consumed and the restorations that consumed them. */
  timeline: SessionUndoTimelineValue
  /** Reapply what the newest undone turn left. */
  redoTurn: () => Promise<void>
  t: TrajectoryTranslate
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/**
 * The state an undo left behind: the turn suffix it consumed starts at the
 * lowest undone turn, so the workspace now matches the state before it, and the
 * restoration row reports that number and when it finished.
 * @param timeline - journal timeline read for this session.
 * @returns the pending restoration, or `undefined` when nothing is undone.
 */
function pendingRestoration(
  timeline: SessionUndoTimelineValue,
): { readonly state: number; readonly at: number } | undefined {
  const undoneTurns = timeline.turns
    .filter(turn => turn.undone !== undefined)
    .map(turn => turn.turn)
  const newest = timeline.restorations.findLast(restoration => restoration.kind === 'undo')
  if (undoneTurns.length === 0 || newest === undefined) return undefined
  return { state: Math.min(...undoneTurns) - 1, at: newest.at }
}

/**
 * Lists workspace checkpoints in the Trajectory sidebar, marking the current
 * state, the turns an undo consumed, and the restoration that replaced them.
 * Rewindable rows keep their "Restore" button; an undone suffix offers "Redo".
 * @param props - checkpoints, the fork action, the journal timeline, redo, and copy.
 */
export function CheckpointTree({ checkpoints, rewindAt, timeline, redoTurn, t }: CheckpointTreeProps) {
  const [busyTurn, setBusyTurn] = useState<number | null>(null)
  const [errorTurn, setErrorTurn] = useState<number | null>(null)
  const [redoing, setRedoing] = useState(false)
  const [redoFailed, setRedoFailed] = useState(false)

  const handleRestore = async (turn: number) => {
    setBusyTurn(turn)
    setErrorTurn(null)
    try {
      await rewindAt(turn)
    } catch {
      setErrorTurn(turn)
    } finally {
      setBusyTurn(null)
    }
  }

  const handleRedo = async () => {
    setRedoing(true)
    setRedoFailed(false)
    try {
      await redoTurn()
    } catch {
      setRedoFailed(true)
    } finally {
      setRedoing(false)
    }
  }

  const undoneTurns = new Set(
    timeline.turns.filter(turn => turn.undone !== undefined).map(turn => turn.turn),
  )
  const restoration = pendingRestoration(timeline)
  // Show most recent checkpoints first. Without a restoration the newest
  // checkpoint is the workspace now; with one, the restoration row is.
  const currentTurn = restoration === undefined
    ? Math.max(0, ...checkpoints.map(cp => cp.turn))
    : null
  const ordered = [...checkpoints].reverse()

  return (
    <div className={css.panel}>
      <div className={css.panelHeader}>
        <span className={css.panelTitle}>{t('checkpoint.panel.title')}</span>
      </div>
      {ordered.length === 0 && (
        <div className={css.empty}>{t('checkpoint.panel.empty')}</div>
      )}
      {restoration !== undefined && (
        <div className={css.item} data-checkpoint-state="restoration">
          <span className={css.dot} data-rewindable="true" />
          <span className={css.itemText}>
            <span className={css.itemLabel}>
              {t('checkpoint.panel.restored', { state: String(restoration.state) })}
            </span>
            <span className={css.itemMeta}>
              {`${formatTime(restoration.at)} · ${t('checkpoint.panel.current')}`}
            </span>
            {redoFailed && (
              <span className={css.itemMeta}>{t('checkpoint.panel.redoFailed')}</span>
            )}
          </span>
          <button
            type="button"
            className={css.restoreBtn}
            disabled={redoing}
            onClick={() => { void handleRedo() }}
          >
            {redoing ? '…' : t('checkpoint.panel.redo')}
          </button>
        </div>
      )}
      {ordered.map((cp) => {
        const state: RowState = undoneTurns.has(cp.turn)
          ? 'undone'
          : currentTurn === cp.turn ? 'current' : 'older'
        return (
          <div key={cp.seq} className={css.item} data-checkpoint-state={state}>
            <span className={css.dot} data-rewindable={String(cp.rewindable)} />
            <span className={css.itemText}>
              <span className={css.itemLabel}>
                {t('checkpoint.panel.turn', { turn: String(cp.turn) })}
              </span>
              <span className={css.itemMeta}>
                {state === 'current'
                  ? `${formatTime(cp.time)} · ${t('checkpoint.panel.current')}`
                  : state === 'undone'
                    ? `${formatTime(cp.time)} · ${t('checkpoint.panel.undone')}`
                    : formatTime(cp.time)}
              </span>
              {errorTurn === cp.turn && (
                <span className={css.itemMeta} style={{ color: 'var(--dsw-alias-state-error-primary)' }}>
                  {t('checkpoint.panel.restoreFailed')}
                </span>
              )}
            </span>
            {cp.rewindable && (
              <button
                type="button"
                className={css.restoreBtn}
                disabled={busyTurn !== null}
                onClick={() => { void handleRestore(cp.turn) }}
              >
                {busyTurn === cp.turn ? '…' : t('checkpoint.panel.restore')}
              </button>
            )}
            {!cp.rewindable && cp.nonRewindableReasons !== undefined && (
              <span className={css.itemMeta} title={cp.nonRewindableReasons.join(', ')}>
                {t('checkpoint.panel.locked')}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
