// @vitest-environment jsdom
/** The two ways to a proposal: the `preview_change` row, and the line above the composer that opens it by itself. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { ProposalDock } from '../src/client/ProposalDock.tsx'
import type { ProposalDockProps } from '../src/client/ProposalDock.tsx'
import { ProposalRow } from '../src/client/ProposalRow.tsx'
import type { ProposalRowProps } from '../src/client/ProposalRow.tsx'

afterEach(cleanup)

const RUNNING = { argsRaw: '{}' }
const done = (meta?: unknown, isError = false) => ({ kind: 'result', isError, content: [], meta })
const known = (state: string, extra: object = {}) => ({ id: 'p1', title: 'Green', state, ...extra })

function mount(block: unknown, proposals: unknown[] | undefined, extra: object = {}) {
  const open = vi.fn()
  const element = (next: unknown, list: unknown): React.ReactElement => (
    <ProposalRow {...{ block: next, open, t: makeTranslate(en), useProjection: () => list, ...extra } as unknown as ProposalRowProps} />
  )
  const view = render(element(block, proposals))
  return { open, show: (next: unknown, list: unknown) => { view.rerender(element(next, list)) } }
}

const state = (): string | null => screen.getByRole('status').textContent

describe('ProposalRow', () => {
  it('follows a proposal while it is prepared and afterwards', () => {
    const m = mount(RUNNING, undefined)
    expect(state()).toBe('')
    m.show(RUNNING, [known('preparing', { stage: 'copying' })])
    expect(state()).toBe(en['state.copying'])
    expect(screen.getByText('Green')).toBeTruthy()
    m.show(RUNNING, [known('building', { stage: 'capturing' })])
    expect(state()).toBe(en['state.capturing'])
    m.show(done({ proposal: 'p1' }), [known('ready')])
    expect(state()).toBe(en['state.ready'])
    fireEvent.click(screen.getByRole('button', { name: en['row.open'] }))
    expect(m.open).toHaveBeenCalledExactlyOnceWith('p1')
    m.show(done({ proposal: 'p1' }), [known('applied')])
    expect(state()).toBe(en['state.applied'])
    m.show(done({ proposal: 'p1' }), [known('failed')])
    expect(state()).toBe(en['state.failed'])
  })

  it('names nothing before the running call has a proposal', () => {
    mount(RUNNING, [known('ready')])
    expect(state()).toBe('')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('names a stage that has no step yet as the first one', () => {
    mount(done({ proposal: 'p1' }), [known('preparing')])
    expect(state()).toBe(en['state.copying'])
  })

  it.each([
    ['a failed call', done({ proposal: 'p1' }, true)], ['no metadata', done()], ['a list', done([])], ['nothing', done(null)], ['another shape', done({ proposal: 1 })],
  ])('says that no proposal was made for %s', (_case, block) => {
    const inspect = vi.fn()
    mount(block, [known('ready')], { inspect })
    expect(state()).toBe(en['row.failed'])
    expect(screen.queryByRole('button', { name: en['row.open'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '…' }))
    expect(inspect).toHaveBeenCalled()
  })
})

describe('ProposalDock', () => {
  function dock(proposals: unknown[] | undefined) {
    const open = vi.fn()
    const element = (list: unknown): React.ReactElement => (
      <ProposalDock {...{ open, t: makeTranslate(en), useProjection: () => list } as unknown as ProposalDockProps} />
    )
    const view = render(element(proposals))
    return { open, container: view.container, show: (list: unknown[]) => { view.rerender(element(list)) } }
  }

  it('opens the comparison once, when the proposal the user waited for is ready', () => {
    const m = dock(undefined)
    expect(m.container.textContent).toBe('')
    m.show([known('preparing', { stage: 'copying' })])
    m.show([known('building', { stage: 'starting' })])
    expect(state()).toBe(en['state.starting'])
    expect(m.open).not.toHaveBeenCalled()
    m.show([known('ready')])
    expect(m.open).toHaveBeenCalledExactlyOnceWith('p1')
    m.show([known('conflict')])
    m.show([known('ready'), { ...known('building', { stage: 'copying' }), id: 'p2' }])
    m.show([known('ready'), { ...known('ready'), id: 'p2' }])
    expect(m.open).toHaveBeenLastCalledWith('p2')
    m.show([known('applied'), { ...known('discarded'), id: 'p2' }])
    expect(m.container.textContent).toBe('')
  })

  it('offers a proposal of an earlier visit without opening it', () => {
    const m = dock([known('ready')])
    expect(m.open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en['row.open'] }))
    expect(m.open).toHaveBeenCalledExactlyOnceWith('p1')
  })
})
