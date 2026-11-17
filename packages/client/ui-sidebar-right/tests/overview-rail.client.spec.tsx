// @vitest-environment jsdom
/**
 * The Overview island: open on mount, holding its own column, with the rows its
 * `sidebar.right.overview.*` seats contribute. Folding is a gesture that a remount forgets, and the
 * island steps aside while the right panel is expanded.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { OverviewRail } from '../src/client/shell/OverviewRail.tsx'
import type { OverviewRailProps } from '../src/client/shell/OverviewRail.tsx'
import { createSidebarRightStore } from '../src/client/stores.ts'

const SESSION = 's-test' as SessionId

afterEach(cleanup)

/** Test-local selector hook over a framework-neutral store instance. */
function hookOf<T>(inst: { subscribe: (fn: () => void) => () => void; getSnapshot: () => T }) {
  return function useSelector<S>(sel: (s: T) => S): S {
    return sel(useSyncExternalStore(inst.subscribe, inst.getSnapshot))
  }
}

function mountRail() {
  const owners: Array<{ name: string; dismiss: () => void }> = []
  const instance = createSidebarRightStore(() => ({ kind: 'guide', title: 'Start' })).create()
  const props = {
    sessionId: SESSION,
    useStore: hookOf(instance),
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
  return { instance, view, seats, toggle, owners }
}

describe('OverviewRail', () => {
  it('opens on mount, holding its column, with the primary, secondary and task seats', () => {
    const { view, seats, toggle } = mountRail()
    const rail = view.container.querySelector('aside')
    expect(rail?.getAttribute('aria-label')).toBe('overview.title')
    expect(rail?.hasAttribute('data-open')).toBe(true)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(seats()).toEqual([
      'sidebar.right.overview.nav',
      'sidebar.right.overview.more',
      'sidebar.right.overview.tasks',
    ])
  })

  it('folds to the header in place and opens again, without remembering the fold', () => {
    const { view, toggle } = mountRail()
    const panel = (): HTMLElement | null => view.container.querySelector('[data-overview-panel]')
    fireEvent.click(toggle())
    expect(view.container.querySelector('aside')?.hasAttribute('data-open')).toBe(false)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(panel()?.getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(panel()?.getAttribute('aria-hidden')).toBeNull()

    fireEvent.click(toggle())
    cleanup()
    const remount = mountRail()
    expect(remount.toggle().getAttribute('aria-expanded')).toBe('true')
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

  it('steps aside while the right panel is expanded', () => {
    const { instance, view } = mountRail()
    act(() => { instance.actions.setExpanded(SESSION, true) })
    expect(view.container.querySelector('[data-sidebar-right-overview]')).toBeNull()

    act(() => { instance.actions.setExpanded(SESSION, false) })
    expect(view.container.querySelector('[data-sidebar-right-overview]')).not.toBeNull()
  })

  it('hands every seat a dismiss it can call after acting', () => {
    const { owners } = mountRail()
    for (const owner of owners) expect(() => { owner.dismiss() }).not.toThrow()
  })
})
