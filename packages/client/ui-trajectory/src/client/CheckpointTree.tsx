import { useState } from 'react'
import type { TrajectoryCheckpointState } from './trajectory-contract.ts'
import css from './CheckpointTree.module.css'

interface CheckpointTreeProps {
  checkpoints: readonly TrajectoryCheckpointState[]
  /** Fork and rewind to before the given turn. Returns the new session id. */
  rewindAt: (turn: number) => Promise<void>
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/**
 * Lists workspace checkpoints in the Trajectory sidebar with per-row
 * "Restore" buttons that fork the session and rewind to before that turn.
 */
export function CheckpointTree({ checkpoints, rewindAt }: CheckpointTreeProps) {
  const [busyTurn, setBusyTurn] = useState<number | null>(null)
  const [errorTurn, setErrorTurn] = useState<number | null>(null)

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

  // Show most recent checkpoints first.
  const ordered = [...checkpoints].reverse()

  return (
    <div className={css.panel}>
      <div className={css.panelHeader}>
        <span className={css.panelTitle}>Checkpoints</span>
      </div>
      {ordered.length === 0 && (
        <div className={css.empty}>No checkpoints recorded</div>
      )}
      {ordered.map(cp => (
        <div key={cp.seq} className={css.item}>
          <span className={css.dot} data-rewindable={String(cp.rewindable)} />
          <span className={css.itemText}>
            <span className={css.itemLabel}>Turn {cp.turn}</span>
            <span className={css.itemMeta}>{formatTime(cp.time)}</span>
            {errorTurn === cp.turn && (
              <span className={css.itemMeta} style={{ color: 'var(--dsw-alias-state-error-primary)' }}>
                Restore failed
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
              {busyTurn === cp.turn ? '…' : 'Restore'}
            </button>
          )}
          {!cp.rewindable && cp.nonRewindableReasons !== undefined && (
            <span className={css.itemMeta} title={cp.nonRewindableReasons.join(', ')}>locked</span>
          )}
        </div>
      ))}
    </div>
  )
}
