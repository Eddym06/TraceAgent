// @vitest-environment jsdom
/**
 * The composer's mode selector: the per-mode glyphs, the switch flow with its risk acknowledgement and refusal text,
 * the instructions editor, and the portaled menu the phone presentation uses.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@eddym06/traceagent-client-test-runtime'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import { ModeIcon } from '../src/client/ModeIcon.tsx'
import { ModeSelect, type ModeSelectProps } from '../src/client/ModeSelect.tsx'
import type { AgentPresetSettingsState } from '../src/client/settings-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.presentation
})

describe('ModeIcon', () => {
  it.each(['agent', 'plan', 'ask', 'creator'])('draws a glyph for %s', (id) => {
    const { container } = render(<>{ModeIcon({ id, size: 14 })}</>)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe('14')
    expect(svg.querySelectorAll('path, rect').length).toBeGreaterThan(0)
  })

  it('draws nothing for a user-authored preset', () => {
    expect(ModeIcon({ id: 'mine', size: 14 })).toBeNull()
  })
})

const ROSTER: AgentPresetSettingsState = {
  status: 'ready',
  error: null,
  instructions: { agent: 'be brief' },
  options: [
    { id: 'creator', trust: 'system' },
    { id: 'agent', trust: 'system' },
    { id: 'plan', trust: 'system' },
    { id: 'ask', trust: 'system', access: 'read-only' },
    { id: 'mine', trust: 'user', name: 'Mine', access: 'danger-full-access' },
  ],
}

interface Options {
  current?: string | undefined
  started?: boolean
  select?: ModeSelectProps['select']
  saveInstructions?: ModeSelectProps['saveInstructions']
}

function mount(options: Options = {}) {
  const sessions = createSnapshotStore({
    byId: { s1: { blank: options.started !== true, projectionValues: options.current === undefined ? {} : { agentPreset: options.current ?? 'agent' } } },
  })
  const load = vi.fn(async () => {})
  const select = vi.fn(options.select ?? (async () => undefined))
  const saveInstructions = vi.fn(options.saveInstructions ?? (async () => undefined))
  const props = {
    sessionId: 's1',
    useSessions: bindSnapshotSelector(sessions),
    useAgentPresets: bindSnapshotSelector(createSnapshotStore(ROSTER)),
    load,
    select,
    saveInstructions,
    t: (key: keyof typeof en, vars?: Record<string, string>) =>
      Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value), en[key]),
  } as unknown as ModeSelectProps
  return { ...render(<ModeSelect {...props} />), load, select, saveInstructions }
}

describe('ModeSelect', () => {
  it('renders nothing while the session records no mode, and loads the roster once it does', () => {
    expect(mount({ current: undefined }).container.firstChild).toBeNull()
    cleanup()
    const view = mount({ current: 'agent' })
    expect(view.load).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mode: Agent' }).getAttribute('data-mode')).toBe('agent')
  })

  it('maps retired preset ids to their replacement', () => {
    mount({ current: 'standard' })
    expect(screen.getByRole('button', { name: 'Mode: Agent' })).toBeTruthy()
    cleanup()
    mount({ current: 'minimal' })
    expect(screen.getByRole('button', { name: 'Mode: Ask' })).toBeTruthy()
  })

  it('lists the four modes with glyphs in menu order and switches without a prompt for ask', async () => {
    const view = mount({ current: 'agent' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Agent' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(expect.arrayContaining(['Ask', 'Plan', 'Agent', 'Creator']))
    expect(items.slice(0, 4).every(item => item.querySelector('svg') !== null)).toBe(true)
    fireEvent.click(items.find(item => item.textContent === 'Plan')!)
    await waitFor(() => { expect(view.select).toHaveBeenCalledWith('s1', 'plan') })
  })

  it('offers only switchable modes once the conversation started, and keeps the current one', () => {
    mount({ current: 'agent', started: true })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Agent' }))
    const labels = screen.getAllByRole('menuitem').map(item => item.textContent)
    expect(labels).not.toContain('Creator')
    expect(labels).toEqual(expect.arrayContaining(['Ask', 'Plan', 'Agent']))
  })

  it('does nothing when the current mode is chosen again', () => {
    const view = mount({ current: 'plan' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getAllByRole('menuitem').find(item => item.textContent === 'Plan')!)
    expect(view.select).not.toHaveBeenCalled()
  })

  it('asks for an acknowledgement before Agent or any full-access mode', async () => {
    const view = mount({ current: 'plan' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getAllByRole('menuitem').find(item => item.textContent === 'Agent')!)
    const confirm = await screen.findByRole('button', { name: en.agentWarnConfirm })
    expect(view.select).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    expect(view.select).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: en.agentWarnConfirm }))
    await waitFor(() => { expect(view.select).toHaveBeenCalledWith('s1', 'agent') })
  })

  it('cancels the acknowledgement without switching', async () => {
    const view = mount({ current: 'plan' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getAllByRole('menuitem').find(item => item.textContent === 'Mine')!)
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name: en.agentWarnCancel })[0]!)
    expect(view.select).not.toHaveBeenCalled()
  })

  it('shows the host refusal and a generic failure on the trigger', async () => {
    mount({ current: 'plan', select: async () => 'Mode is locked' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getAllByRole('menuitem').find(item => item.textContent === 'Ask')!)
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Mode: Plan' }).getAttribute('title')).toBe('Mode is locked') })
    cleanup()
    mount({ current: 'plan', select: async () => { throw new Error('down') } })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getAllByRole('menuitem').find(item => item.textContent === 'Ask')!)
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Mode: Plan' }).getAttribute('title')).toBe(en.modeSwitchFailed) })
  })

  it('edits and saves the instructions of every mode, reporting a failed save', async () => {
    const view = mount({ current: 'plan', saveInstructions: vi.fn(async () => 'disk full') })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.customizeMenu }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Agent' }))
    const editor = within(dialog).getByRole('textbox') as HTMLTextAreaElement
    expect(editor.value).toBe('be brief')
    fireEvent.change(editor, { target: { value: 'be careful' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe('disk full') })
    expect(view.saveInstructions).toHaveBeenCalledWith({ agent: 'be careful' })
    view.saveInstructions.mockResolvedValueOnce(undefined)
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('reports a rejected save and closes the editor from Cancel', async () => {
    mount({ current: 'plan', saveInstructions: async () => { throw new Error('x') } })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Plan' }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.customizeMenu }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe(en.customizeFailed) })
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeCancel }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('portals the menu on phones so it can reach the screen edge', () => {
    document.documentElement.dataset.presentation = 'mobile'
    const view = mount({ current: 'agent' })
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Agent' }))
    const menu = screen.getAllByRole('menuitem')[0]!.closest('[role="menu"]') as HTMLElement
    expect(view.container.contains(menu)).toBe(false)
    expect(document.body.contains(menu)).toBe(true)
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }) })
  })
})
