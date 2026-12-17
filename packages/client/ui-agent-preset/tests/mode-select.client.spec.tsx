// @vitest-environment jsdom
/**
 * The composer's mode menu: the per-mode glyphs, the mode switch with its Full
 * Access acknowledgement and refusal text, the per-mode access selector and
 * badge, the instructions editor, the turn limit, and the portaled card.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@eddym06/traceagent-client-test-runtime'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import { ModeIcon } from '../src/client/ModeIcon.tsx'
import { ACCESS_LEVELS, ModeSelect, type ModeSelectProps } from '../src/client/ModeSelect.tsx'
import type { AgentPresetSettingsState } from '../src/client/settings-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
})

describe('ModeIcon', () => {
  it.each(['agent', 'plan', 'manual', 'creator'])('draws a glyph for %s', (id) => {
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
  modeAccess: { agent: 'semi-access', plan: 'workspace-write' },
  options: [
    { id: 'creator', trust: 'system' },
    { id: 'agent', trust: 'system' },
    { id: 'plan', trust: 'system' },
    { id: 'manual', trust: 'system' },
    { id: 'mine', trust: 'user', name: 'Mine' },
  ],
}

type Save = ModeSelectProps['saveInstructions']

interface Options {
  current?: string | undefined
  started?: boolean
  roster?: Partial<AgentPresetSettingsState>
  permissions?: unknown
  select?: ModeSelectProps['select']
  setAccess?: ModeSelectProps['setAccess']
  command?: ModeSelectProps['command']
  saveInstructions?: Save
}

function mount(options: Options = {}) {
  const projectionValues: Record<string, unknown> = options.current === undefined ? {} : { agentPreset: options.current }
  if (options.permissions !== undefined) projectionValues.permissions = options.permissions
  const sessions = createSnapshotStore({ byId: { s1: { blank: options.started !== true, projectionValues } } })
  const load = vi.fn(async () => {})
  const select = vi.fn(options.select ?? (async () => undefined))
  const setAccess = vi.fn(options.setAccess ?? (async () => undefined))
  const command = vi.fn(options.command ?? (async () => true))
  const saveInstructions = vi.fn<Save>(options.saveInstructions ?? (async () => undefined))
  const props = {
    sessionId: 's1',
    useSessions: bindSnapshotSelector(sessions),
    useAgentPresets: bindSnapshotSelector(createSnapshotStore({ ...ROSTER, ...options.roster })),
    load,
    select,
    setAccess,
    command,
    saveInstructions,
    t: (key: keyof typeof en, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), en[key]),
  } as unknown as ModeSelectProps
  return { ...render(<ModeSelect {...props} />), load, select, setAccess, command, saveInstructions }
}

/** Open the card from the trigger named after the current mode. */
function openMenu(name: string): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: `Mode: ${name}` }))
  return screen.getByRole('dialog')
}

/** The mode rows of an open card. */
function modeRows(card: HTMLElement): HTMLElement[] {
  return within(card).getAllByRole('button').filter(button => button.getAttribute('aria-pressed') !== null)
}

/** One mode row of an open card, by the start of its visible text. */
function modeRow(card: HTMLElement, name: string): HTMLElement {
  return modeRows(card).find(button => (button.textContent ?? '').startsWith(name))!
}

/** The access selector of one mode in an open card. */
function accessGroup(card: HTMLElement, name: string): HTMLElement {
  return within(card).getByRole('radiogroup', { name: `Access for ${name}` })
}

describe('ModeSelect', () => {
  it('renders nothing while the session records no mode or the roster is empty, and loads the roster once it does', () => {
    expect(mount({ current: undefined }).container.firstChild).toBeNull()
    cleanup()
    expect(mount({ current: 'agent', roster: { options: [] } }).container.firstChild).toBeNull()
    cleanup()
    const view = mount({ current: 'agent' })
    expect(view.load).toHaveBeenCalled()
    const trigger = screen.getByRole('button', { name: 'Mode: Agent' })
    expect(trigger.getAttribute('data-mode')).toBe('agent')
    expect(trigger.getAttribute('title')).toBe(`Agent · ${en.accessSemi} · ${en.presetAgentDescription}`)
  })

  it('maps retired preset ids to their replacement', () => {
    mount({ current: 'standard' })
    expect(screen.getByRole('button', { name: 'Mode: Agent' })).toBeTruthy()
    cleanup()
    mount({ current: 'minimal' })
    expect(screen.getByRole('button', { name: 'Mode: Manual' })).toBeTruthy()
  })

  it('lists Agent, Plan and Creator with their access beside the name, and hides Manual', () => {
    const view = mount({ current: 'agent' })
    const card = openMenu('Agent')
    expect(view.container.contains(card)).toBe(false)
    expect(document.body.contains(card)).toBe(true)
    const rows = modeRows(card)
    expect(rows.map(row => row.textContent)).toEqual([
      `Agent${en.accessSemi}`, `Plan${en.accessSandbox}`, 'Creator', 'Mine',
    ])
    expect(rows.every(row => row.querySelector('svg') !== null)).toBe(true)
    expect(rows[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(rows[0]!.querySelector('[data-access]')!.getAttribute('data-access')).toBe('semi-access')
    // Only Agent and Plan carry the access selector.
    expect(within(card).getAllByRole('radiogroup').map(group => group.getAttribute('aria-label')))
      .toEqual(['Access for Agent', 'Access for Plan'])
    expect(within(accessGroup(card, 'Agent')).getByRole('radio', { name: en.accessSemi }).getAttribute('aria-checked')).toBe('true')
  })

  it('keeps Manual listed while a session still runs it, on Sandbox by default', () => {
    mount({ current: 'manual', roster: { modeAccess: {} } })
    const card = openMenu('Manual')
    expect(modeRow(card, 'Manual').textContent).toBe(`Manual${en.accessSandbox}`)
  })

  it('shows no badge for an access the selector does not offer', () => {
    mount({ current: 'agent', roster: { modeAccess: { agent: 'read-only' } } })
    expect(screen.getByRole('button', { name: 'Mode: Agent' }).getAttribute('title')).toBe(`Agent · ${en.presetAgentDescription}`)
    const card = openMenu('Agent')
    expect(modeRow(card, 'Agent').textContent).toBe('Agent')
  })

  it('offers only the access levels the host has, and no selector when it has none of them', () => {
    mount({ current: 'agent', permissions: { options: [{ value: 'workspace-write' }, { value: 'full-access' }] } })
    let card = openMenu('Agent')
    expect(accessGroup(card, 'Agent').textContent).toBe(`${en.accessFull}${en.accessSandbox}`)
    cleanup()
    mount({ current: 'agent', permissions: { options: [{ value: 'read-only' }] } })
    card = openMenu('Agent')
    expect(within(card).queryByRole('radiogroup')).toBeNull()
  })

  it('switches mode without a prompt unless the target mode runs with Full Access', async () => {
    const view = mount({ current: 'agent' })
    fireEvent.click(modeRow(openMenu('Agent'), 'Plan'))
    await waitFor(() => { expect(view.select).toHaveBeenCalledWith('s1', 'plan') })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does nothing when the current mode is chosen again', () => {
    const view = mount({ current: 'plan' })
    fireEvent.click(modeRow(openMenu('Plan'), 'Plan'))
    expect(view.select).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks for an acknowledgement before moving to a mode that runs with Full Access', async () => {
    const view = mount({ current: 'plan', roster: { modeAccess: { agent: 'full-access' } } })
    fireEvent.click(modeRow(openMenu('Plan'), 'Agent'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(en.fullWarnTitle.replace('{name}', 'Agent'))).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en.agentWarnConfirm }))
    expect(view.select).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: en.agentWarnConfirm }))
    await waitFor(() => { expect(view.select).toHaveBeenCalledWith('s1', 'agent') })
  })

  it('cancels the acknowledgement without switching', async () => {
    const view = mount({ current: 'plan', roster: { modeAccess: { agent: 'full-access' } } })
    fireEvent.click(modeRow(openMenu('Plan'), 'Agent'))
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('button', { name: en.agentWarnCancel })[0]!)
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(view.select).not.toHaveBeenCalled()
  })

  it('offers only switchable modes once the conversation started', () => {
    mount({ current: 'agent', started: true })
    const card = openMenu('Agent')
    expect(modeRow(card, 'Creator')).toHaveProperty('disabled', true)
    expect(modeRow(card, 'Plan')).toHaveProperty('disabled', false)
  })

  it('locks every other mode while a started session runs Creator', () => {
    mount({ current: 'creator', started: true })
    expect(screen.getByRole('button', { name: 'Mode: Creator' }).getAttribute('title')).toBe(`Creator · ${en.presetCreatorDescription}`)
    const card = openMenu('Creator')
    expect(modeRow(card, 'Agent')).toHaveProperty('disabled', true)
    expect(within(card).queryByRole('radiogroup')).toBeNull()
  })

  it('saves a new access level for a mode and reloads the roster', async () => {
    const view = mount({ current: 'agent' })
    const plan = accessGroup(openMenu('Agent'), 'Plan')
    fireEvent.click(within(plan).getByRole('radio', { name: en.accessSandbox }))
    expect(view.setAccess).not.toHaveBeenCalled()
    fireEvent.click(within(plan).getByRole('radio', { name: en.accessSemi }))
    await waitFor(() => { expect(view.setAccess).toHaveBeenCalledWith('s1', 'plan', 'semi-access') })
    await waitFor(() => { expect(view.load).toHaveBeenCalledTimes(2) })
  })

  it('asks before Full Access, then saves it on confirmation', async () => {
    const view = mount({ current: 'agent' })
    fireEvent.click(within(accessGroup(openMenu('Agent'), 'Agent')).getByRole('radio', { name: en.accessFull }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(en.fullWarnTitle.replace('{name}', 'Agent'))).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: en.fullWarnConfirm }))
    await waitFor(() => { expect(view.setAccess).toHaveBeenCalledWith('s1', 'agent', 'full-access') })
  })

  it('shows a refused access change, and a generic failure when the call throws', async () => {
    const view = mount({ current: 'agent', setAccess: async () => 'unknown access' })
    fireEvent.click(within(accessGroup(openMenu('Agent'), 'Agent')).getByRole('radio', { name: en.accessSandbox }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mode: Agent' }).getAttribute('title')).toBe(`Agent · ${en.accessSemi} · unknown access`)
    })
    expect(view.load).toHaveBeenCalledTimes(1)
    cleanup()
    mount({ current: 'agent', setAccess: async () => { throw new Error('down') } })
    fireEvent.click(within(accessGroup(openMenu('Agent'), 'Agent')).getByRole('radio', { name: en.accessSandbox }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mode: Agent' }).getAttribute('title')).toBe(`Agent · ${en.accessSemi} · ${en.accessFailed}`)
    })
  })

  it('shows the host refusal beside the trigger, and a generic failure when the call throws', async () => {
    mount({ current: 'plan', select: async () => 'Mode is locked' })
    fireEvent.click(modeRow(openMenu('Plan'), 'Creator'))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mode: Plan' }).getAttribute('title')).toBe(`Plan · ${en.accessSandbox} · Mode is locked`)
    })
    // The reason also shows beside the trigger, so the revert is never silent.
    expect(screen.getByRole('alert').textContent).toBe('Mode is locked')
    cleanup()
    mount({ current: 'plan', select: async () => { throw new Error('down') } })
    fireEvent.click(modeRow(openMenu('Plan'), 'Creator'))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mode: Plan' }).getAttribute('title')).toBe(`Plan · ${en.accessSandbox} · ${en.modeSwitchFailed}`)
    })
  })

  it('labels an unknown current mode by its id', () => {
    mount({ current: 'ghost' })
    expect(screen.getByRole('button', { name: 'Mode: ghost' }).getAttribute('title')).toBe('ghost')
  })

  it('edits and saves the instructions of every mode, reporting a failed save', async () => {
    const view = mount({ current: 'plan', saveInstructions: async () => 'disk full' })
    fireEvent.click(within(openMenu('Plan')).getByRole('button', { name: en.customizeMenu }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('tab', { name: 'Plan' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Agent' }))
    const editor = within(dialog).getByRole('textbox') as HTMLTextAreaElement
    expect(editor.value).toBe('be brief')
    fireEvent.change(editor, { target: { value: 'be careful' } })
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Plan' }))
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '   ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe('disk full') })
    expect(view.saveInstructions).toHaveBeenCalledWith({ agent: 'be careful' })
    view.saveInstructions.mockResolvedValueOnce(undefined)
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(view.load).toHaveBeenCalledTimes(2)
  })

  it('reports a rejected save and closes the editor from Cancel', async () => {
    mount({ current: 'plan', saveInstructions: async () => { throw new Error('x') } })
    fireEvent.click(within(openMenu('Plan')).getByRole('button', { name: en.customizeMenu }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeSave }))
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe(en.customizeFailed) })
    fireEvent.click(within(dialog).getByRole('button', { name: en.customizeCancel }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('shows the turn limit under the instructions and runs the limits command from its dialog', async () => {
    const view = mount({ current: 'agent', permissions: { limits: { steps: 40, warnAt: 0.8 } } })
    const card = openMenu('Agent')
    const extras = within(card).getAllByRole('button').filter(button => button.getAttribute('aria-pressed') === null)
    expect(extras.map(button => button.textContent)).toEqual([en.customizeMenu, `${en.limitsMenu}40 steps`])
    fireEvent.click(extras[1]!)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: en.limitsClear }))
    await waitFor(() => { expect(view.command).toHaveBeenCalledWith('s1', '/limits clear') })
  })

  it('survives a limits command that throws', async () => {
    const view = mount({ current: 'agent', command: async () => { throw new Error('gone') } })
    fireEvent.click(within(openMenu('Agent')).getByRole('button', { name: `${en.limitsMenu}${en.limitsNone}` }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: en.limitsMinutes }), { target: { value: '5' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.limitsApply }))
    await waitFor(() => { expect(view.command).toHaveBeenCalledWith('s1', '/limits minutes=5 warn=80') })
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Mode: Agent' })).toHaveProperty('disabled', false) })
  })

  it('closes the card on Escape, on an outside press, and from the trigger', () => {
    mount({ current: 'agent' })
    const card = openMenu('Agent')
    fireEvent.keyDown(card, { key: 'ArrowDown' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mode: Agent' }))
    openMenu('Agent')
    act(() => { fireEvent.pointerDown(document.body) })
    expect(screen.queryByRole('dialog')).toBeNull()
    openMenu('Agent')
    fireEvent.click(screen.getByRole('button', { name: 'Mode: Agent' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Escape on the trigger closes an open card and does nothing to a closed one.
    const trigger = screen.getByRole('button', { name: 'Mode: Agent' })
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    openMenu('Agent')
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers Implement on a started Plan session, which moves it to Agent', async () => {
    const view = mount({ current: 'plan', started: true })
    fireEvent.click(screen.getByRole('button', { name: en.implementPlan }))
    await waitFor(() => { expect(view.select).toHaveBeenCalledWith('s1', 'agent') })
  })

  it('lists the access levels in the order the selector shows them', () => {
    expect(ACCESS_LEVELS.map(level => level.value)).toEqual(['full-access', 'semi-access', 'workspace-write'])
  })
})
