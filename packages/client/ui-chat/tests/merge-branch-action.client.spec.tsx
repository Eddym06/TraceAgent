// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { MergeBranchAction, type MergeBranchActionProps } from '../src/client/settings/MergeBranchAction.tsx'
import { en } from '../src/client/locale.ts'

afterEach(cleanup)

const SID = 'child' as SessionId
const PARENT = 'parent' as SessionId
const plan = {
  baseManifestId: 'base', destManifestId: 'dest', incomingManifestId: 'incoming',
  autoApply: [{ path: 'safe.txt', action: 'incoming' as const }], textMerge: [],
  conflicts: [{ path: 'shared.txt', reason: 'text-overlap' as const }],
}

function mount(options: {
  parent?: SessionId
  origin?: 'subagent'
  parentCwd?: string
  preview?: MergeBranchActionProps['preview']
  propose?: MergeBranchActionProps['propose']
  applyMerge?: MergeBranchActionProps['applyMerge']
} = {}) {
  const preview = options.preview ?? vi.fn(async () => ({ parentSessionId: PARENT, plan }))
  const propose = options.propose ?? vi.fn(async () => ({
    proposals: [{ path: 'shared.txt', reason: 'text-overlap' as const, mergedText: 'combined' }],
  }))
  const applyMerge = options.applyMerge ?? vi.fn(async () => {})
  const props = {
    sessionId: SID,
    useSessions: (selector: (state: unknown) => unknown) => selector({
      byId: {
        [SID]: { parentId: options.parent, origin: options.origin, cwd: '/w' },
        ...options.parentCwd === undefined ? {} : { [PARENT]: { cwd: options.parentCwd } },
      },
    }),
    preview, propose, applyMerge, t: makeTranslate(en),
  } as unknown as MergeBranchActionProps
  render(<MergeBranchAction {...props} />)
  return { preview, propose, applyMerge }
}

it('shows only for ordinary child sessions and keeps proposals unapproved', async () => {
  mount()
  expect(screen.queryByText('Merge branch')).toBeNull()
  cleanup()
  mount({ parent: PARENT, origin: 'subagent' })
  expect(screen.queryByText('Merge branch')).toBeNull()
  cleanup()
  mount({ parent: PARENT, parentCwd: '/quick-start' })
  expect(screen.queryByText('Merge branch')).toBeNull()
  cleanup()
  mount({ parent: PARENT, parentCwd: '/w' })
  expect(screen.queryByText('Merge branch')).not.toBeNull()
  cleanup()
  const actions = mount({ parent: PARENT })
  fireEvent.click(screen.getByText('Merge branch'))
  expect(await screen.findByText('safe.txt')).toBeDefined()
  expect(screen.getByText('1 automatic changes · 1 conflicts')).toBeDefined()
  const apply = screen.getByText('Apply to parent branch')
  expect(apply).toHaveProperty('disabled', true)
  fireEvent.change(screen.getByLabelText('Instructions for the proposal'), { target: { value: 'keep both' } })
  fireEvent.click(screen.getByText('Ask TraceAgent to propose'))
  await waitFor(() => { expect(screen.getByLabelText('Merged contents for shared.txt')).toHaveProperty('value', 'combined') })
  expect(actions.propose).toHaveBeenCalledWith({ childSessionId: SID, plan, context: 'keep both' })
  expect(apply).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByLabelText('I approve this resolution'))
  expect(apply).toHaveProperty('disabled', false)
  fireEvent.click(apply)
  await waitFor(() => { expect(actions.applyMerge).toHaveBeenCalledWith({
    childSessionId: SID, plan, approvedConflicts: [{ path: 'shared.txt', mergedText: 'combined' }],
  }) })
  expect(await screen.findByText('Branch changes merged')).toBeDefined()
  fireEvent.click(screen.getByText('Close'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('allows editing a resolution but requires approval again', async () => {
  mount({ parent: PARENT })
  fireEvent.click(screen.getByText('Merge branch'))
  await screen.findByText('safe.txt')
  fireEvent.click(screen.getByLabelText('I approve this resolution'))
  expect(screen.getByText('Apply to parent branch')).toHaveProperty('disabled', false)
  fireEvent.change(screen.getByLabelText('Merged contents for shared.txt'), { target: { value: 'manual' } })
  expect(screen.getByText('Apply to parent branch')).toHaveProperty('disabled', true)
})

it('applies a conflict-free plan after preview', async () => {
  const applyMerge = vi.fn(async () => {})
  mount({ parent: PARENT, preview: async () => ({ parentSessionId: PARENT, plan: { ...plan, conflicts: [] } }), applyMerge })
  fireEvent.click(screen.getByText('Merge branch'))
  await screen.findByText('safe.txt')
  expect(screen.queryByText('Ask TraceAgent to propose')).toBeNull()
  fireEvent.click(screen.getByText('Apply to parent branch'))
  await waitFor(() => {
    expect(applyMerge).toHaveBeenCalledWith({ childSessionId: SID, plan: { ...plan, conflicts: [] }, approvedConflicts: [] })
  })
})

it('reports preview, proposal, and apply failures without changing approval', async () => {
  mount({ parent: PARENT, preview: async () => { throw new Error('preview down') } })
  fireEvent.click(screen.getByText('Merge branch'))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Merge failed: Error: preview down')
  cleanup()
  mount({ parent: PARENT, propose: async () => { throw new Error('model down') } })
  fireEvent.click(screen.getByText('Merge branch'))
  await screen.findByText('safe.txt')
  fireEvent.click(screen.getByText('Ask TraceAgent to propose'))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Merge failed: Error: model down')
  cleanup()
  mount({ parent: PARENT, applyMerge: async () => { throw new Error('stale') } })
  fireEvent.click(screen.getByText('Merge branch'))
  await screen.findByText('safe.txt')
  fireEvent.click(screen.getByLabelText('I approve this resolution'))
  fireEvent.click(screen.getByText('Apply to parent branch'))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Merge failed: Error: stale')
})
