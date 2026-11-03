// @vitest-environment jsdom
/**
 * The Overview rail: always shown, with the rows its `sidebar.right.overview.*` seats contribute. A row that
 * acts is handed a `dismiss` it can call; the rail never closes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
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
  return { view, seats, owners }
}

describe('OverviewRail', () => {
  it('is always drawn, with its heading and the primary, secondary and task seats, keeping the submenu folded', () => {
    const { view, seats } = mountRail()
    expect(view.container.querySelector('aside')?.getAttribute('aria-label')).toBe('overview.title')
    expect(view.container.textContent).toContain('overview.title')
    expect(seats()).toEqual([
      'sidebar.right.overview.nav',
      'sidebar.right.overview.more',
      'sidebar.right.overview.tasks',
    ])
  })

  it('unfolds the MCP & Skills submenu from its row and folds it again', () => {
    const { view, seats } = mountRail()
    const row = view.container.querySelector<HTMLElement>('[data-overview-row][aria-expanded]')
    if (row === null) throw new Error('expected the MCP & Skills row')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(seats()).toContain('sidebar.right.overview.extensions')
    fireEvent.click(row)
    expect(seats()).not.toContain('sidebar.right.overview.extensions')
  })

  it('hands every seat a dismiss that does nothing, because the rail has nothing to close', () => {
    const { owners } = mountRail()
    const spy = vi.fn()
    for (const owner of owners) expect(() => { owner.dismiss(); spy() }).not.toThrow()
    expect(spy).toHaveBeenCalledTimes(owners.length)
  })
})
