// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConversationSlotProps } from '../src/client/contract/slots.ts'
import { CommandPalette } from '../src/client/skeleton/CommandPalette.tsx'
import { GLOBAL_SHORTCUTS, matchGlobalShortcut } from '../src/client/skeleton/global-shortcuts.ts'

afterEach(cleanup)

const t = ((key: string) => key) as unknown as ConversationSlotProps['t']

function key(init: KeyboardEventInit & { target?: HTMLElement }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, ...init })
  if (init.target !== undefined) Object.defineProperty(event, 'target', { value: init.target })
  return event
}

describe('global shortcuts', () => {
  it('matches the palette on Ctrl+K and Cmd+K in either letter case', () => {
    expect(matchGlobalShortcut(key({ key: 'k', ctrlKey: true }))).toBe('palette')
    expect(matchGlobalShortcut(key({ key: 'K', metaKey: true }))).toBe('palette')
    expect(matchGlobalShortcut(key({ key: 'k' }))).toBeUndefined()
  })

  it('matches a new Session on Alt+N by physical key and nothing with other modifiers', () => {
    expect(matchGlobalShortcut(key({ key: '˜', code: 'KeyN', altKey: true }))).toBe('newSession')
    expect(matchGlobalShortcut(key({ key: 'n', code: 'KeyN', altKey: true, ctrlKey: true }))).toBeUndefined()
    expect(matchGlobalShortcut(key({ key: 'n', code: 'KeyN' }))).toBeUndefined()
  })

  it('opens the shortcut list on ? only while the user is not typing', () => {
    expect(matchGlobalShortcut(key({ key: '?', shiftKey: true }))).toBe('help')
    const input = document.createElement('input')
    expect(matchGlobalShortcut(key({ key: '?', shiftKey: true, target: input }))).toBeUndefined()
    const editor = document.createElement('div')
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    expect(matchGlobalShortcut(key({ key: '?', shiftKey: true, target: editor }))).toBeUndefined()
  })

  it('lists reference-only shortcuts without a handler', () => {
    const reference = GLOBAL_SHORTCUTS.filter(shortcut => shortcut.handle === undefined).map(shortcut => shortcut.keys)
    expect(reference).toEqual(['Ctrl+F', 'Ctrl+Enter', 'Esc'])
  })
})

describe('command palette actions', () => {
  const sessions = {
    byId: {
      s1: { id: 's1', displayTitle: 'Current task', blank: false, running: false },
      s2: { id: 's2', displayTitle: 'Other task', blank: false, running: true },
    },
  }
  const workspaces = { items: [{ workspaceId: 'w1', title: 'App', path: '/app', sessionIds: ['s1', 's2'] }] }

  function mount(overrides: { onNewSession?: (() => void) | undefined } = {}) {
    const props = {
      openSession: vi.fn(), selectWorkspace: vi.fn(async () => {}), onClose: vi.fn(),
      onNewSession: 'onNewSession' in overrides ? overrides.onNewSession : vi.fn(),
    }
    const view = render(
      <CommandPalette
        sessionId="s1"
        useSessions={select => select(sessions as never)}
        useWorkspaces={select => select(workspaces as never)}
        t={t}
        {...props}
      />,
    )
    return { view, props }
  }

  it('starts a new Session from the action and closes', () => {
    const { view, props } = mount()
    fireEvent.click(view.getByText('palette.action.newSession'))
    expect(props.onNewSession).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('hides the action when no Workspace holds the open Session', () => {
    const { view } = mount({ onNewSession: undefined })
    expect(view.queryByText('palette.action.newSession')).toBeNull()
  })

  it('opens the chosen Session instead of only closing', () => {
    const { view, props } = mount()
    fireEvent.click(view.getByText('Other task'))
    expect(props.openSession).toHaveBeenCalledWith('s2')
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the new-Session and shortcut-list keys in the shortcut reference', () => {
    const { view } = mount()
    const keys = [...view.container.ownerDocument.querySelectorAll('kbd')].map(node => node.textContent)
    expect(keys).toEqual(expect.arrayContaining(['Alt+N', '?', 'Ctrl+K']))
  })

  it('gives the results listbox an accessible name', () => {
    const { view } = mount()
    const listbox = view.container.ownerDocument.querySelector('[role="listbox"]')
    expect(listbox?.getAttribute('aria-label')).toBe('palette.aria')
  })

  it('navigates items with ArrowDown/ArrowUp and opens the active item on Enter', () => {
    const { view, props } = mount()
    const input = view.getByLabelText('palette.searchAria')
    // Item 0: newSession, Item 1: s1, Item 2: s2 ('Other task').
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(props.openSession).toHaveBeenCalledWith('s2')
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
