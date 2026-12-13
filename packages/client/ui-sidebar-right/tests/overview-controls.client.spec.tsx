// @vitest-environment jsdom
/**
 * The header's corner control: the toggle expands and collapses the panel,
 * reporting which through `aria-pressed`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@eddym06/traceagent-session/types'
import { OverviewControls } from '../src/client/shell/OverviewControls.tsx'
import type { OverviewControlsProps } from '../src/client/shell/OverviewControls.tsx'
import { createSidebarRightStore } from '../src/client/stores.ts'

const SESSION = 's-test' as SessionId

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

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
  return { instance, view, toggle }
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

describe('OverviewControls restart to update', () => {
  it('keeps the window and reports the failure when the host did not apply the update', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { href: window.location.href, reload })
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        // The host answers 200 with updated: false for a dirty worktree.
        return new Response(JSON.stringify({ apply: { updated: false, message: 'Working tree has local changes' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ check: { available: true } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { view } = mountControls()
    const button = await waitFor(() => {
      const found = view.container.querySelector<HTMLButtonElement>('[data-testid="restart-to-update-btn"]')
      if (found === null) throw new Error('expected the restart button')
      return found
    })
    fireEvent.click(button)
    await waitFor(() => { expect(button.getAttribute('data-failed')).toBe('true') })
    expect(reload).not.toHaveBeenCalled()
    expect(button.textContent).toBe('update.failed')
    expect(button.getAttribute('title')).toBe('Working tree has local changes')
    expect(button.disabled).toBe(false)
  })

  it('reloads once the host reports the update applied', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { href: window.location.href, reload })
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
      ? new Response(JSON.stringify({ apply: { updated: true } }), { status: 200 })
      : new Response(JSON.stringify({ check: { available: true } }), { status: 200 })))
    const { view } = mountControls()
    const button = await waitFor(() => {
      const found = view.container.querySelector<HTMLButtonElement>('[data-testid="restart-to-update-btn"]')
      if (found === null) throw new Error('expected the restart button')
      return found
    })
    fireEvent.click(button)
    await waitFor(() => { expect(reload).toHaveBeenCalledTimes(1) })
  })
})
