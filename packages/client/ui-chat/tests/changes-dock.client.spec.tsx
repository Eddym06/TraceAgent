// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { ChangesDock, type ChangesDockProps } from '../src/client/chat/ChangesDock.tsx'
import { markKept, resetKept } from '../src/client/chat/keep-state.ts'
import { markUndone, resetUndone } from '../src/client/chat/undo-state.ts'
import type { UndoReport, UndoTurnsCall } from '../src/client/contract/undo.ts'
import { en } from '../src/client/locale.ts'

const SESSION = 'session-1' as SessionId

beforeEach(() => {
  resetKept()
  resetUndone()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const ROWS = [
  { turn: 1, state: 'tracking', reasons: [], untrackedTools: [] },
  { turn: 2, state: 'tracking', reasons: [], untrackedTools: [] },
] as const

const REPORT: UndoReport = {
  applied: [
    { path: 'src/a.ts', action: 'restored', linesAdded: 10, linesRemoved: 2 },
    { path: 'new.txt', action: 'removed', linesAdded: 3 },
  ],
  conflicts: [],
  skipped: 0,
  totalLinesAdded: 13,
  totalLinesRemoved: 2,
}

interface Harness {
  readonly props: ChangesDockProps
  readonly undoTurns: ReturnType<typeof vi.fn>
  readonly openReview: ReturnType<typeof vi.fn>
}

function harness(over: { rows?: readonly unknown[]; running?: boolean; report?: UndoReport; noUndo?: boolean } = {}): Harness {
  const undoTurns = vi.fn().mockResolvedValue(over.report ?? REPORT)
  const openReview = vi.fn()
  const rows = over.rows ?? ROWS
  const props = {
    sessionId: SESSION,
    session: { running: over.running ?? false },
    // The selector is applied to a snapshot shaped like the one the dock reads rows from.
    useChat: (select: (snapshot: unknown) => unknown) => select({
      timeline: {
        turnOrder: rows.map((_, index) => index + 1),
        turns: new Map(rows.map((row, index) => [index + 1, {
          start: {
            type: 'turn/start',
            data: { rewindable: false, nonRewindableReasons: ['isolation-disabled'], undo: row },
          },
        }])),
      },
    }),
    undoTurns: over.noUndo === true ? undefined : undoTurns as unknown as UndoTurnsCall,
    openReview,
    t: makeTranslate(en),
  } as unknown as ChangesDockProps
  return { props, undoTurns, openReview }
}

describe('ChangesDock', () => {
  it('renders nothing without a host undo, without covered turns, or while a turn runs', async () => {
    const none = harness({ noUndo: true })
    const view = render(<ChangesDock {...none.props} />)
    expect(view.container.innerHTML).toBe('')
    view.unmount()

    const empty = harness({ rows: [] })
    const emptyView = render(<ChangesDock {...empty.props} />)
    expect(emptyView.container.innerHTML).toBe('')
    expect(empty.undoTurns).not.toHaveBeenCalled()
    emptyView.unmount()

    const busy = harness({ running: true })
    const busyView = render(<ChangesDock {...busy.props} />)
    expect(busyView.container.innerHTML).toBe('')
    expect(busy.undoTurns).not.toHaveBeenCalled()
  })

  it('reads the pending suffix with a dry run and states files and totals', async () => {
    const { props, undoTurns } = harness()
    render(<ChangesDock {...props} />)
    await screen.findByText('2 files changed')
    expect(undoTurns).toHaveBeenCalledWith({
      sessionId: SESSION, fromTurn: 1, dryRun: true, partial: true, allowLimited: true,
    })
    expect(screen.getByText('+13')).toBeDefined()
    expect(screen.getByText('−2')).toBeDefined()
  })

  it('lists each file with its own counts when opened, and opens Review from a file or the button', async () => {
    const { props, openReview } = harness()
    render(<ChangesDock {...props} />)
    await screen.findByText('2 files changed')
    expect(document.querySelector('[data-changes-list]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /2 files changed/ }))
    const list = document.querySelector('[data-changes-list]')
    expect(list?.querySelectorAll('li')).toHaveLength(2)
    fireEvent.click(screen.getByTitle('src/a.ts'))
    fireEvent.click(screen.getByRole('button', { name: en['changes.review'] }))
    expect(openReview).toHaveBeenCalledTimes(2)
  })

  it('hides after Keep, and returns when a later turn changes more', async () => {
    const { props } = harness()
    const view = render(<ChangesDock {...props} />)
    await screen.findByText('2 files changed')
    fireEvent.click(screen.getByRole('button', { name: en['changes.keep'] }))
    expect(view.container.innerHTML).toBe('')

    const later = harness({ rows: [...ROWS, { turn: 3, state: 'tracking', reasons: [], untrackedTools: [] }] })
    view.rerender(<ChangesDock {...later.props} />)
    await screen.findByText('2 files changed')
    expect(later.undoTurns).toHaveBeenCalledWith(expect.objectContaining({ fromTurn: 3 }))
  })

  it('opens the undo dialog from Undo, and hides once the turns are marked undone', async () => {
    const { props, undoTurns } = harness()
    const view = render(<ChangesDock {...props} />)
    await screen.findByText('2 files changed')
    fireEvent.click(screen.getByRole('button', { name: en['changes.undo'] }))
    await waitFor(() => { expect(document.querySelector('[role="dialog"]')).not.toBeNull() })
    expect(undoTurns).toHaveBeenCalledTimes(2)
    act(() => { markUndone(SESSION, { from: 1, through: 2 }) })
    expect(view.container.querySelector('[data-changes-dock]')).toBeNull()
  })

  it('stays hidden when the dry run finds nothing to restore or fails', async () => {
    const quiet = harness({ report: { applied: [], conflicts: [], skipped: 0 } })
    const view = render(<ChangesDock {...quiet.props} />)
    await waitFor(() => { expect(quiet.undoTurns).toHaveBeenCalled() })
    expect(view.container.innerHTML).toBe('')
    view.unmount()

    const failing = harness()
    failing.undoTurns.mockRejectedValue(new Error('boom'))
    const failedView = render(<ChangesDock {...failing.props} />)
    await waitFor(() => { expect(failing.undoTurns).toHaveBeenCalled() })
    expect(failedView.container.innerHTML).toBe('')
  })

  it('keeps a turn already kept in this tab out of the dock from the start', () => {
    markKept(SESSION, 2)
    const { props, undoTurns } = harness()
    const view = render(<ChangesDock {...props} />)
    expect(view.container.innerHTML).toBe('')
    expect(undoTurns).not.toHaveBeenCalled()
  })
})
