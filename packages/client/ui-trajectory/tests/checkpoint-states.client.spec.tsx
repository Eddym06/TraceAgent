// @vitest-environment jsdom
/**
 * Checkpoint panel rows: the current state, the turns an undo consumed, the
 * restoration that replaced them, and the redo and restore actions.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionUndoTimelineValue } from '@eddym06/traceagent-api-session-controller/types'
import { CheckpointTree } from '../src/client/CheckpointTree.tsx'
import type { TrajectoryCheckpointState } from '../src/client/trajectory-contract.ts'
import { t } from './locale.client.ts'

afterEach(cleanup)

const checkpoints: readonly TrajectoryCheckpointState[] = [
  { seq: 1, time: 1_000, turn: 1, rewindable: true },
  { seq: 2, time: 2_000, turn: 2, rewindable: true },
  { seq: 3, time: 3_000, turn: 3, rewindable: false, nonRewindableReasons: ['node-modules-excluded'] },
]

function renderTree(options: {
  readonly timeline?: SessionUndoTimelineValue
  readonly rewindAt?: (turn: number) => Promise<void>
  readonly redoTurn?: () => Promise<void>
} = {}) {
  return render(
    <CheckpointTree
      checkpoints={checkpoints}
      rewindAt={options.rewindAt ?? (async () => {})}
      timeline={options.timeline ?? { turns: [], restorations: [] }}
      redoTurn={options.redoTurn ?? (async () => {})}
      t={t}
    />,
  )
}

function restoration(at: number, ofTurn: number): SessionUndoTimelineValue['restorations'][number] {
  return {
    version: 1, id: `undo-${String(ofTurn)}-1`, sessionId: 's1', root: '/workspace',
    at, ofTurn, kind: 'undo', mode: 'all', entries: [],
  }
}

function rows(container: HTMLElement, state: string): readonly Element[] {
  return [...container.querySelectorAll(`[data-checkpoint-state="${state}"]`)]
}

/** The one restore button a row renders; indexing would widen to `undefined`. */
function onlyRestoreButton(): HTMLElement {
  const found = screen.getAllByText('Restore')[0]
  if (found === undefined) throw new Error('no Restore button rendered')
  return found
}

describe('CheckpointTree states', () => {
  it('marks the newest checkpoint as the current state and the rest as older', () => {
    const { container } = renderTree()
    expect(rows(container, 'current')).toHaveLength(1)
    expect(rows(container, 'older')).toHaveLength(2)
    expect(rows(container, 'undone')).toHaveLength(0)
    expect(screen.getByText('Checkpoints')).toBeTruthy()
  })

  it('marks every consumed turn undone and reports the restoration', () => {
    const { container } = renderTree({
      timeline: {
        turns: [
          { turn: 1 },
          { turn: 2, undone: { at: 5_000, mode: 'all' } },
          { turn: 3, undone: { at: 5_000, mode: 'all' } },
        ],
        restorations: [restoration(5_000, 2)],
      },
    })
    expect(rows(container, 'undone')).toHaveLength(2)
    expect(rows(container, 'current')).toHaveLength(0)
    expect(rows(container, 'restoration')).toHaveLength(1)
    expect(screen.getByText('Restored to state 1')).toBeTruthy()
    expect(screen.getAllByText(/Undone/)).toHaveLength(2)
  })

  it('shows the empty state without checkpoints', () => {
    render(
      <CheckpointTree
        checkpoints={[]}
        rewindAt={async () => {}}
        timeline={{ turns: [], restorations: [] }}
        redoTurn={async () => {}}
        t={t}
      />,
    )
    expect(screen.getByText('No checkpoints recorded')).toBeTruthy()
  })

  it('reports a non-rewindable turn as locked', () => {
    renderTree()
    expect(screen.getByText('locked')).toBeTruthy()
  })
})

describe('CheckpointTree actions', () => {
  it('rewinds to the requested turn', async () => {
    const rewindAt = vi.fn(async () => {})
    renderTree({ rewindAt })
    fireEvent.click(onlyRestoreButton())
    // The newest rewindable turn: turn 3 has no checkpoint to fork from.
    expect(rewindAt).toHaveBeenCalledWith(2)
  })

  it('reports a failed restore on its own row', async () => {
    const rewindAt = vi.fn(async () => { throw new Error('fork refused') })
    renderTree({ rewindAt })
    fireEvent.click(onlyRestoreButton())
    expect(await screen.findByText('Restore failed')).toBeTruthy()
  })

  it('redoes the newest undone turn from the restoration row', async () => {
    const redoTurn = vi.fn(async () => {})
    renderTree({
      timeline: {
        turns: [{ turn: 1 }, { turn: 2, undone: { at: 5_000, mode: 'all' } }],
        restorations: [restoration(5_000, 2)],
      },
      redoTurn,
    })
    fireEvent.click(screen.getByText('Redo'))
    await vi.waitFor(() => { expect(redoTurn).toHaveBeenCalledTimes(1) })
  })

  it('reports a failed redo on the restoration row', async () => {
    const redoTurn = vi.fn(async () => { throw new Error('nothing to redo') })
    renderTree({
      timeline: {
        turns: [{ turn: 1, undone: { at: 5_000, mode: 'all' } }],
        restorations: [restoration(5_000, 1)],
      },
      redoTurn,
    })
    fireEvent.click(screen.getByText('Redo'))
    expect(await screen.findByText('Redo failed')).toBeTruthy()
  })
})
