// @vitest-environment jsdom
/**
 * The Overview island: a floating toggle with the rows its `sidebar.right.overview.*` seats contribute.
 * Closed it renders nothing but the pill; open it drops the rows, and a row that acts is handed a
 * `dismiss` that folds it back.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { OverviewRail } from '../src/client/shell/OverviewRail.tsx'
import type { OverviewRailProps } from '../src/client/shell/OverviewRail.tsx'

afterEach(cleanup)

function mountRail() {
  const owners: Array<{ name: string; dismiss: () => void }> = []
  const props = {
    // Copy is the dictionary's contract; the key stands in for the translation.
    t: (key: string) => key,
    renderSlot: (name: string, owner: { dismiss: () => void }) => {
      owners.push({ name, dismiss: owner.dismiss })
      return <span data-seat={name} />
    },
  } as unknown as OverviewRailProps
  const view = render(<OverviewRail {...props} />)
  const seats = (): string[] => [...view.container.querySelectorAll('[data-seat]')].map(seat => seat.getAttribute('data-seat') ?? '')
  const toggle = (): HTMLElement => {
    const button = view.container.querySelector<HTMLElement>('[data-overview-toggle]')
    if (button === null) throw new Error('expected the Overview toggle')
    return button
  }
  const open = (): void => { fireEvent.click(toggle()) }
  return { view, seats, toggle, open, owners }
}

describe('OverviewRail', () => {
  it('floats as a closed pill, spending no column and rendering no seat', () => {
    const { view, seats, toggle } = mountRail()
    expect(view.container.querySelector('aside')?.getAttribute('aria-label')).toBe('overview.title')
    expect(view.container.textContent).toContain('overview.title')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(view.container.querySelector('[data-overview-panel]')).toBeNull()
    expect(seats()).toEqual([])
  })

  it('unfolds the primary, secondary and task seats, keeping the submenu folded', () => {
    const { seats, toggle, open } = mountRail()
    open()
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(seats()).toEqual([
      'sidebar.right.overview.nav',
      'sidebar.right.overview.more',
      'sidebar.right.overview.tasks',
    ])
  })

  it('unfolds the MCP & Skills submenu from its row and folds it again', () => {
    const { view, seats, open } = mountRail()
    open()
    const row = view.container.querySelector<HTMLElement>('[data-overview-row][aria-expanded]')
    if (row === null) throw new Error('expected the MCP & Skills row')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(seats()).toContain('sidebar.right.overview.extensions')
    fireEvent.click(row)
    expect(seats()).not.toContain('sidebar.right.overview.extensions')
  })

  it('folds back when a row dismisses it', () => {
    const { view, toggle, open, owners } = mountRail()
    open()
    expect(owners.length).toBeGreaterThan(0)
    act(() => { for (const owner of owners) owner.dismiss() })
    expect(view.container.querySelector('[data-overview-panel]')).toBeNull()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('folds on Escape and on a pointer landing outside it', () => {
    const { view, toggle, open } = mountRail()
    open()
    fireEvent.keyDown(view.container.querySelector('aside') as HTMLElement, { key: 'Escape' })
    expect(toggle().getAttribute('aria-expanded')).toBe('false')

    open()
    fireEvent.pointerDown(document.body)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('stays open while the pointer lands inside it', () => {
    const { view, toggle, open } = mountRail()
    open()
    fireEvent.pointerDown(view.container.querySelector('[data-overview-panel]') as HTMLElement)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })
})
