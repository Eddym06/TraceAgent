// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en as commonEn } from '@eddym06/traceagent-client-locale/src/locales/en.ts'
import { UndoDialog, refusalText, reasonText, type UndoDialogProps } from '../src/client/chat/undo-dialog.tsx'
import { isUndone, markUndone, resetUndone } from '../src/client/chat/undo-state.ts'
import { en, es } from '../src/client/locale.ts'
import type { UndoReport, UndoTurnsCall } from '../src/client/contract/undo.ts'

const t = makeTranslate(en, commonEn)

afterEach(() => {
  cleanup()
  resetUndone()
})

const rows: UndoDialogProps['turns'] = [
  { turn: 1, state: 'tracking', reasons: [], untrackedTools: [] },
  { turn: 2, state: 'partial', reasons: ['shell-not-tracked'], untrackedTools: ['bash'] },
]

const report = (overrides: Partial<UndoReport> = {}): UndoReport => ({
  applied: [{ path: 'src/a.txt', action: 'restored' }, { path: 'b.txt', action: 'removed' }],
  conflicts: [],
  skipped: 0,
  ...overrides,
})

const withConflict = report({ conflicts: [{ path: 'c.txt', reason: 'content-changed' }] })

const refusal = (reason: string): Error => Object.assign(new Error('refused'), { rpcError: { details: { reason } } })

function harness(call: UndoTurnsCall, props: Partial<UndoDialogProps> = {}) {
  const onClose = vi.fn()
  const onUndone = vi.fn()
  render(
    <UndoDialog
      sessionId={'s1'}
      turns={rows}
      busy={false}
      undoTurns={call}
      t={t}
      onClose={onClose}
      onUndone={onUndone}
      {...props}
    />,
  )
  return { onClose, onUndone }
}

const ready = async (call: ReturnType<typeof vi.fn>): Promise<void> => {
  await waitFor(() => { expect(call).toHaveBeenCalled() })
  await waitFor(() => { expect(screen.getByRole('dialog').getAttribute('data-view')).not.toBe('loading') })
}

describe('undo dialog plan', () => {
  it('opens on the clicked turn, dry-runs it, and lists each file with what will happen to it', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call)
    await ready(call)

    expect(call).toHaveBeenCalledWith({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(screen.getByText('Restore your files to how they were before turn 1. This also undoes 1 later turn(s).')).toBeDefined()
    expect(screen.getByText('2 file(s) will change')).toBeDefined()
    expect(screen.getByText('Restore')).toBeDefined()
    expect(screen.getByText('Remove')).toBeDefined()
    expect(screen.getByText('a.txt')).toBeDefined()
    expect(screen.getByText('src/')).toBeDefined()
    // Journal coverage warning and the tool the journal does not see.
    expect(screen.getByText('Some changes in these turns were not recorded, so a few files may stay as they are.')).toBeDefined()
    expect(screen.getByText('Changes involving bash may not be fully recorded; some may remain after undo.')).toBeDefined()
    expect(screen.getByRole('dialog').getAttribute('data-undo-state')).toBe('partial')
  })

  it('shows the measured line counts per file and for the whole turn', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report({
      applied: [
        { path: 'src/a.txt', action: 'restored', linesAdded: 3, linesRemoved: 1 },
        { path: 'b.txt', action: 'removed', linesAdded: 2 },
        { path: 'big.bin', action: 'restored' },
      ],
      totalLinesAdded: 5,
      totalLinesRemoved: 1,
    }))
    harness(call)
    await ready(call)

    const rows = [...document.querySelectorAll('li[data-tone]')]
    expect(rows.map(row => row.querySelector('[data-change-counts]')?.textContent ?? null))
      .toEqual(['+3 −1', '+2', null])
    // The turn total sits in the section heading, spelled for a screen reader.
    const heading = document.querySelector('[class*="sectionTitle"] [data-change-counts]')
    expect(heading?.textContent).toBe('+5 −1')
    expect(heading?.getAttribute('aria-label')).toBe('5 added, 1 removed')
  })

  it('labels shell comparisons without claiming a verified writer', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report({
      applied: [{ path: 'file.txt', action: 'restored', origin: 'shell-comparison' }],
    }))
    harness(call)
    await ready(call)
    expect(screen.getByText('Observed during a shell command; writer unknown')).toBeDefined()
  })

  it('auto-continues resend and hides partial/untracked banners when a shell turn changed zero files', async () => {
    const emptyReport = report({ applied: [] })
    const call = vi.fn<UndoTurnsCall>(async () => emptyReport)
    const onUndone = vi.fn()
    harness(call, {
      turns: [{ turn: 1, state: 'partial', reasons: [], untrackedTools: ['pwsh'] }],
      autoEmpty: true,
      onUndone,
    })
    await waitFor(() => { expect(onUndone).toHaveBeenCalledWith({ from: 1, through: 1 }) })
    expect(call).toHaveBeenCalledWith({ sessionId: 's1', fromTurn: 1, dryRun: true })
    expect(call).toHaveBeenCalledWith({ sessionId: 's1', fromTurn: 1 })

    cleanup()
    const manualCall = vi.fn<UndoTurnsCall>(async () => emptyReport)
    harness(manualCall, {
      turns: [{ turn: 1, state: 'partial', reasons: [], untrackedTools: ['pwsh'] }],
    })
    await ready(manualCall)
    expect(screen.getByText('Nothing to undo')).toBeDefined()
    expect(
      screen.queryByText('Some changes in these turns were not recorded, so a few files may stay as they are.'),
    ).toBeNull()
    expect(
      screen.queryByText('Changes involving pwsh may not be fully recorded; some may remain after undo.'),
    ).toBeNull()
  })

  it('renders the same plan with no counts when the host measured nothing', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call)
    await ready(call)

    expect(document.querySelector('[data-change-counts]')).toBeNull()
    expect(screen.getByText('2 file(s) will change')).toBeDefined()
    expect(screen.getByText('Restore')).toBeDefined()
  })

  it('keeps the section total equal to the rows for added, removed, modified, mixed, and binary files', async () => {
    const cases: readonly {
      readonly name: string
      readonly applied: UndoReport['applied']
    }[] = [
      {
        name: 'added only',
        applied: [
          { path: 'a.txt', action: 'restored', linesAdded: 4, linesRemoved: 0 },
          { path: 'b.txt', action: 'restored', linesAdded: 2, linesRemoved: 0 },
        ],
      },
      {
        name: 'removed only',
        applied: [
          { path: 'a.txt', action: 'removed', linesAdded: 0, linesRemoved: 3 },
          { path: 'b.txt', action: 'removed', linesAdded: 0, linesRemoved: 1 },
        ],
      },
      {
        name: 'modified',
        applied: [
          { path: 'a.txt', action: 'restored', linesAdded: 2, linesRemoved: 2 },
          { path: 'b.txt', action: 'restored', linesAdded: 1, linesRemoved: 3 },
        ],
      },
      {
        name: 'mixed with a binary file the source could not measure',
        applied: [
          { path: 'a.txt', action: 'restored', linesAdded: 3 },
          { path: 'b.bin', action: 'restored' },
          { path: 'c.txt', action: 'removed', linesRemoved: 2 },
        ],
      },
      {
        name: 'nothing measured',
        applied: [{ path: 'a.bin', action: 'restored' }, { path: 'b.bin', action: 'restored' }],
      },
    ]

    for (const testCase of cases) {
      cleanup()
      // A Host total that disagrees with the rows must not leak into the heading.
      const call = vi.fn<UndoTurnsCall>(async () => report({
        applied: testCase.applied,
        totalLinesAdded: 99,
        totalLinesRemoved: 99,
      }))
      harness(call)
      await ready(call)

      const rowCounts = [...document.querySelectorAll('li[data-tone] [data-change-counts]')]
        .map(node => node.textContent)
      const heading = document.querySelector('[class*="sectionTitle"] [data-change-counts]')
      const expectedAdded = testCase.applied.reduce((sum, file) => sum + (file.linesAdded ?? 0), 0)
      const expectedRemoved = testCase.applied.reduce((sum, file) => sum + (file.linesRemoved ?? 0), 0)
      const measured = testCase.applied.some(file =>
        file.linesAdded !== undefined || file.linesRemoved !== undefined)
      if (!measured) {
        expect(heading, testCase.name).toBeNull()
        continue
      }
      expect(heading?.textContent, testCase.name).toBe(`+${String(expectedAdded)} −${String(expectedRemoved)}`)
      // Every row's own numbers are the ones the heading adds up.
      const rowAdded = rowCounts.reduce((sum, text) => sum + Number(/\+(\d+)/.exec(text ?? '')?.[1] ?? 0), 0)
      const rowRemoved = rowCounts.reduce((sum, text) => sum + Number(/−(\d+)/.exec(text ?? '')?.[1] ?? 0), 0)
      expect(rowAdded, testCase.name).toBe(expectedAdded)
      expect(rowRemoved, testCase.name).toBe(expectedRemoved)
    }
  })

  it('shows a single turn without the later-turns sentence and prefers the interruption warning', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call, { turns: [{ turn: 3, state: 'partial', reasons: ['interrupted'], untrackedTools: [] }] })
    await ready(call)

    expect(screen.getByText('Restore your files to how they were before turn 3.')).toBeDefined()
    expect(screen.getByText('A turn was interrupted before it finished, so its changes may be incomplete.')).toBeDefined()
  })

  it('offers one primary action when nothing conflicts, then confirms with a done state', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    const { onUndone } = harness(call, { turns: [rows[0] as UndoDialogProps['turns'][number], rows[1] as UndoDialogProps['turns'][number]] })
    await ready(call)

    expect(screen.queryByText('Overwrite my edits')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo 2 file(s)' }))

    await waitFor(() => { expect(screen.getByText('Changes undone')).toBeDefined() })
    expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1 })
    expect(screen.getByText('2 file(s) restored.')).toBeDefined()
    expect(onUndone).toHaveBeenCalledWith({ from: 1, through: 2 })
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined()
  })

  it('lets the user keep a file and undoes only the rest', async () => {
    const call = vi.fn<UndoTurnsCall>(async request => (
      request.dryRun === true
        ? report()
        : report({ applied: [{ path: 'b.txt', action: 'removed' }] })
    ))
    const { onUndone } = harness(call)
    await ready(call)

    const kept = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Undo src/a.txt' })
    expect(kept.checked).toBe(true)
    fireEvent.click(kept)
    expect(kept.checked).toBe(false)
    expect(screen.getByText('Keep')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Undo 1 selected file(s)' })).toBeDefined()

    // Checking a kept file puts it back into the selection.
    fireEvent.click(kept)
    expect(kept.checked).toBe(true)
    expect(screen.queryByText('Keep')).toBeNull()
    fireEvent.click(kept)

    fireEvent.click(screen.getByRole('button', { name: 'Undo 1 selected file(s)' }))
    await waitFor(() => { expect(screen.getByText('Selected files restored')).toBeDefined() })

    expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, paths: ['b.txt'], partial: true })
    expect(screen.getByText('1 file(s) restored. Files you kept stay changed and can still be undone.')).toBeDefined()
    expect(screen.getByRole('dialog').getAttribute('data-view')).toBe('done-partial')
    expect(onUndone).not.toHaveBeenCalled()
  })

  it('keeps the action disabled when every file is kept', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call)
    await ready(call)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Undo src/a.txt' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Undo b.txt' }))

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo 0 selected file(s)' }).disabled).toBe(true)
  })

  it('undoes a selected subset around conflicts and leaves the turn available', async () => {
    const call = vi.fn<UndoTurnsCall>(async request => (
      request.dryRun === true
        ? withConflict
        : report({ applied: [], conflicts: withConflict.conflicts })
    ))
    const { onUndone } = harness(call)
    await ready(call)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Undo src/a.txt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo 1 selected file(s)' }))

    await waitFor(() => {
      expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, paths: ['b.txt'], partial: true })
    })
    expect(screen.queryByText('Changes undone')).toBeNull()
    expect(onUndone).not.toHaveBeenCalled()
  })

  it('lists conflicts with a plain reason and offers to skip them or to overwrite', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => withConflict)
    harness(call)
    await ready(call)

    expect(screen.getByText('Not changed')).toBeDefined()
    expect(screen.getByText('changed after the turn')).toBeDefined()
    expect(screen.getByText('Conflict')).toBeDefined()
    expect(screen.queryByRole('button', { name: /Undo 2 file/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Undo what is possible' }))
    await waitFor(() => { expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, partial: true }) })
  })

  it('asks before overwriting the user edits and lets the user go back', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => withConflict)
    harness(call)
    await ready(call)

    fireEvent.click(screen.getByRole('button', { name: 'Overwrite my edits' }))
    expect(screen.getByText('This restores every file in the plan, replaces later edits, and may remove files of unknown origin. Your work may be lost.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByText(/Your work may be lost/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Overwrite my edits' }))
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite and undo' }))
    await waitFor(() => { expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, force: true }) })
  })

  it('shows what is left after a partial undo and keeps the skipped files visible', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => withConflict)
    const { onUndone } = harness(call)
    await ready(call)

    fireEvent.click(screen.getByRole('button', { name: 'Undo what is possible' }))

    await waitFor(() => { expect(screen.getByText('Changes undone')).toBeDefined() })
    expect(screen.getByText(/1 file\(s\) were left untouched\./)).toBeDefined()
    expect(screen.getByText('c.txt')).toBeDefined()
    expect(onUndone).not.toHaveBeenCalled()
  })

  it('re-plans when a conflict appears between the plan and the apply', async () => {
    let applying = false
    const call = vi.fn<UndoTurnsCall>(async () => (applying ? report({ applied: [], conflicts: withConflict.conflicts }) : report()))
    harness(call)
    await ready(call)

    applying = true
    fireEvent.click(screen.getByRole('button', { name: 'Undo 2 file(s)' }))

    await waitFor(() => { expect(screen.getByText('Conflict')).toBeDefined() })
    expect(screen.queryByText('Changes undone')).toBeNull()
  })

  it('says there is nothing to undo and only offers to close', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report({ applied: [] }))
    const { onClose } = harness(call)
    await ready(call)

    expect(screen.getByText('Nothing to undo')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('undo dialog already undone', () => {
  it('says the changes were undone when no skipped file is left to retry', async () => {
    const call = vi.fn<UndoTurnsCall>(async (request) => {
      throw refusal(request.retryConflicts === true ? 'not-partial' : 'already-undone')
    })
    harness(call)

    await waitFor(() => { expect(screen.getByText('Already undone')).toBeDefined() })
    expect(call).toHaveBeenCalledWith({ sessionId: 's1', fromTurn: 1, dryRun: true, retryConflicts: true })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers to retry the files an earlier partial undo skipped', async () => {
    const call = vi.fn<UndoTurnsCall>(async (request) => {
      if (request.retryConflicts === true) return report({ applied: [{ path: 'c.txt', action: 'restored' }] })
      throw refusal('already-undone')
    })
    harness(call)

    await waitFor(() => { expect(screen.getByRole('button', { name: 'Retry skipped files' })).toBeDefined() })
    // A retry already scopes the apply to the skipped paths, so it has no per-file selection.
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry skipped files' }))

    await waitFor(() => { expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, retryConflicts: true }) })
  })

  it('keeps a skipped file visible while it still conflicts, and retries what can be restored around it', async () => {
    const call = vi.fn<UndoTurnsCall>(async (request) => {
      if (request.retryConflicts === true) {
        return report({ applied: [{ path: 'a.txt', action: 'restored' }], conflicts: [{ path: 'c.txt', reason: 'content-changed' }] })
      }
      throw refusal('already-undone')
    })
    harness(call)

    await waitFor(() => { expect(screen.getByRole('button', { name: 'Retry skipped files' })).toBeDefined() })
    expect(screen.getByText('c.txt')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Retry skipped files' }))

    await waitFor(() => {
      expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, retryConflicts: true, partial: true })
    })
  })

  it('offers to overwrite when only conflicts are left to retry', async () => {
    const call = vi.fn<UndoTurnsCall>(async (request) => {
      if (request.retryConflicts === true) {
        return report({ applied: [], conflicts: [{ path: 'c.txt', reason: 'content-changed' }] })
      }
      throw refusal('already-undone')
    })
    harness(call)

    await waitFor(() => { expect(screen.getByText('c.txt')).toBeDefined() })
    expect(screen.queryByText('Already undone')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite my edits' }))
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite and undo' }))

    await waitFor(() => {
      expect(call).toHaveBeenLastCalledWith({ sessionId: 's1', fromTurn: 1, force: true, retryConflicts: true })
    })
  })

  it('treats an empty retry plan as already undone', async () => {
    const call = vi.fn<UndoTurnsCall>(async (request) => {
      if (request.retryConflicts === true) return report({ applied: [] })
      throw refusal('already-undone')
    })
    harness(call)

    await waitFor(() => { expect(screen.getByText('Already undone')).toBeDefined() })
  })
})

describe('undo dialog failures', () => {
  it('explains a refusal in plain words', async () => {
    harness(vi.fn<UndoTurnsCall>(async () => { throw refusal('turn-open') }))

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('A turn is still running. Wait for it to finish.') })
    expect(screen.getByRole('alert').textContent).toContain('Could not undo')
  })

  it('names an unknown refusal reason instead of hiding it', async () => {
    harness(vi.fn<UndoTurnsCall>(async () => { throw refusal('brand-new-reason') }))

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('Undo is not possible: brand-new-reason') })
  })

  it('reports a failure without a refusal reason and a half restored workspace', async () => {
    harness(vi.fn<UndoTurnsCall>(async () => { throw new Error('boom') }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('The undo failed: boom') })
    cleanup()

    harness(vi.fn<UndoTurnsCall>(async () => {
      throw Object.assign(new Error('half'), { rpcError: { details: { rollbackFailed: ['a.txt'] } } })
    }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('Restart TraceAgent') })
  })

  it('stringifies a thrown value that is not an Error', async () => {
    harness(vi.fn<UndoTurnsCall>(async () => { throw 'plain text' }))

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('The undo failed: plain text') })
  })

  it('tells the user a pending undo was finished and the request did not run', async () => {
    const call = vi.fn<UndoTurnsCall>(async request => (
      request.dryRun === true ? report() : report({ applied: [], recovered: { resumed: true, conflicts: [] } })
    ))
    harness(call)
    await ready(call)

    fireEvent.click(screen.getByRole('button', { name: 'Undo 2 file(s)' }))

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('previous undo was interrupted') })
  })
})

describe('undo dialog behaviour', () => {
  it('closes on Escape and on the backdrop but not on a click inside', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    const { onClose } = harness(call)
    await ready(call)

    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('moves focus into the dialog and keeps Tab inside it', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call)
    await ready(call)

    expect(document.activeElement?.id).toBe('undo-dialog-title')
    const buttons = screen.getAllByRole('button')
    const last = buttons.at(-1) as HTMLElement
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(buttons[0])
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    fireEvent.keyDown(document, { key: 'a' })
  })

  it('disables the actions while a turn runs', async () => {
    const call = vi.fn<UndoTurnsCall>(async () => report())
    harness(call, { busy: true })
    await ready(call)

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo 2 file(s)' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Undo src/a.txt' }).disabled).toBe(true)
  })

  it('names conflict and refusal reasons, falling back for unknown ones', () => {
    expect(reasonText('recreated', t)).toBe('recreated after the turn')
    expect(reasonText('symlink', t)).toBe('a symbolic link')
    expect(reasonText('not-a-file', t)).toBe('not a regular file')
    expect(reasonText('prior-unavailable', t)).toBe('no earlier content was recorded')
    expect(reasonText('too-large', t)).toBe('larger than the journal limit')
    expect(reasonText('unreadable', t)).toBe('unreadable')
    expect(reasonText('modified-between-turns', t)).toBe('changed between turns')
    expect(reasonText('mystery', t)).toBe('the journal cannot restore it')
    for (const reason of [
      'undo-in-progress', 'turn-interrupted', 'turn-partial', 'undone-in-range', 'turn-corrupt',
      'turn-unavailable', 'turn-unknown', 'not-in-place', 'not-partial',
    ]) {
      expect(refusalText(reason, t)).not.toContain('Undo is not possible')
    }
  })
})

describe('undone turns store', () => {
  it('remembers which turns a session undid and forgets them on reset', () => {
    expect(isUndone('s1', 2)).toBe(false)
    markUndone('s1', { from: 2, through: 4 })
    expect(isUndone('s1', 2)).toBe(true)
    expect(isUndone('s1', 4)).toBe(true)
    expect(isUndone('s1', 5)).toBe(false)
    expect(isUndone('other', 3)).toBe(false)
    markUndone('s1', { from: 1, through: 1 })
    expect(isUndone('s1', 1)).toBe(true)
    resetUndone()
    expect(isUndone('s1', 2)).toBe(false)
  })
})

describe('undo copy', () => {
  it('keeps Spanish copy for every key the dialog uses', () => {
    const used = Object.keys(en).filter(key => key.startsWith('undo.') || key.startsWith('stats.workspace.'))
    const missing = used.filter(key => (es as Record<string, string | undefined>)[key] === undefined)
    expect(missing).toEqual([])
  })
})
