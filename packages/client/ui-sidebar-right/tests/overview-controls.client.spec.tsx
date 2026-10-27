// @vitest-environment jsdom
/**
 * The header's corner controls: the Overview trigger opens a menu whose rows
 * come from the `sidebar.right.overview.*` seats, and the toggle expands and
 * collapses the panel, reporting which through `aria-pressed`.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { OverviewControls } from '../src/client/shell/OverviewControls.tsx'
import type { OverviewControlsProps } from '../src/client/shell/OverviewControls.tsx'
import { createSidebarRightStore } from '../src/client/stores.ts'

const SESSION = 's-test' as SessionId

afterEach(cleanup)

/** Test-local selector hook over a framework-neutral store instance. */
function hookOf<T>(inst: { subscribe: (fn: () => void) => () => void; getSnapshot: () => T }) {
  return function useSelector<S>(sel: (s: T) => S): S {
    return sel(useSyncExternalStore(inst.subscribe, inst.getSnapshot))
  }
}

/**
 * Mount the controls over a real store instance. They read five props; the
 * rest of the standard kit is framework-injected and never touched here, so one
 * documented cast keeps the harness to what is actually exercised. The seat
 * renderer prints the slot's name so a test can see which seats the menu drew.
 */
function mountControls() {
  const instance = createSidebarRightStore(() => ({ kind: 'guide', title: 'Start' })).create()
  const props = {
    sessionId: SESSION,
    useStore: hookOf(instance),
    actions: instance.actions,
    // Copy is the dictionary's contract; the key stands in for the translation.
    t: (key: string) => key,
    renderSlot: (name: string) => <span data-seat={name} />,
  } as unknown as OverviewControlsProps
  const view = render(<OverviewControls {...props} />)
  const toggle = (): HTMLElement => {
    const control = view.container.querySelector<HTMLElement>('[data-sidebar-right-expand]')
    if (control === null) throw new Error('expected the sidebar toggle')
    return control
  }
  const trigger = (): HTMLElement => {
    const control = view.container.querySelector<HTMLElement>('[aria-haspopup="menu"]')
    if (control === null) throw new Error('expected the overview trigger')
    return control
  }
  const seats = (): string[] =>
    [...view.container.querySelectorAll('[data-seat]')].map(seat => seat.getAttribute('data-seat') ?? '')
  return { instance, view, toggle, trigger, seats }
}

describe('OverviewControls toggle', () => {
  it('offers the way in while the session has no surface yet, and asks the panel to expand', () => {
    const { instance, toggle } = mountControls()
    expect(toggle().getAttribute('aria-label')).toBe('chrome.expandAria')
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle())
    expect(instance.getSnapshot().bySession[SESSION]?.layout.expanded).toBe(true)
  })

  it('stays as the way back out while the panel is shown, and collapses it', () => {
    const { instance, toggle } = mountControls()
    act(() => { instance.actions.setExpanded(SESSION, true) })
    expect(toggle().getAttribute('aria-label')).toBe('chrome.collapseAria')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle())
    expect(instance.getSnapshot().bySession[SESSION]?.layout.expanded).toBe(false)
  })
})

describe('OverviewControls menu', () => {
  it('draws no menu, and asks no seat for rows, until the trigger is pressed', () => {
    const { trigger, seats, view } = mountControls()
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    expect(view.container.querySelector('[role="menu"]')).toBeNull()
    expect(seats()).toEqual([])
  })

  it('opens over the primary, extension, secondary, and task seats, keeping the submenu folded', () => {
    const { trigger, seats, view } = mountControls()
    fireEvent.click(trigger())
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
    expect(view.container.querySelector('[role="menu"]')).not.toBeNull()
    expect(seats()).toEqual([
      'sidebar.right.overview.nav',
      'sidebar.right.overview.more',
      'sidebar.right.overview.tasks',
    ])
  })

  it('unfolds the MCP & Skills submenu from its row and folds it again', () => {
    const { trigger, seats, view } = mountControls()
    fireEvent.click(trigger())
    const row = view.container.querySelector<HTMLElement>('[data-overview-row][aria-expanded]')
    if (row === null) throw new Error('expected the MCP & Skills row')
    fireEvent.click(row)
    expect(seats()).toContain('sidebar.right.overview.extensions')
    fireEvent.click(row)
    expect(seats()).not.toContain('sidebar.right.overview.extensions')
  })

  it('closes on Escape, returning focus to the trigger, and on an outside press', () => {
    const { trigger, view } = mountControls()
    fireEvent.click(trigger())
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(view.container.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger())

    fireEvent.click(trigger())
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' })
    expect(view.container.querySelector('[role="menu"]')).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(view.container.querySelector('[role="menu"]')).toBeNull()
  })

  it('ignores Escape while the menu is closed', () => {
    const { trigger } = mountControls()
    fireEvent.keyDown(trigger(), { key: 'Escape' })
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
  })
})
