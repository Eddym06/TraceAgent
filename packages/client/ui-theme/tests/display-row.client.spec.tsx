// @vitest-environment jsdom
import type { GlobalStandardProps } from '@eddym06/traceagent-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionListState } from '@eddym06/traceagent-api-session-controller/client'
import type { WorkspaceSnapshot } from '@eddym06/traceagent-api-workspace-controller/client'
import { createSnapshotStore } from '@eddym06/traceagent-client-store'
import { bindSnapshotSelector } from '@eddym06/traceagent-client-test-runtime'
import { DisplayRow } from '../src/client/DisplayRow.tsx'
import type { DisplayRowComponentProps } from '../src/client/DisplayRow.tsx'
import { createDisplayRowStore } from '../src/client/settings-store.ts'
import { createDisplayController, DEFAULT_DISPLAY, DISPLAY_STORAGE_KEY, type DisplayPreferences } from '../src/display-preferences.ts'

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

afterEach(() => {
  cleanup()
  document.body.removeAttribute('data-ta-density')
  document.body.removeAttribute('data-ta-contrast')
})

const COPY: Record<string, string> = {
  'display.title': 'Display',
  'display.description': 'Only this browser',
  'display.density.title': 'Density',
  'display.density.compact': 'Compact',
  'display.density.comfortable': 'Comfortable',
  'display.density.spacious': 'Spacious',
  'display.contrast.title': 'Contrast',
  'display.contrast.system': 'System',
  'display.contrast.normal': 'Normal',
  'display.contrast.high': 'High',
}

function emptySessions() {
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined,
  }))
}
function emptyWorkspaces() {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  }))
}

type AttentionSnapshot = Parameters<Parameters<DisplayRowComponentProps['useSessionPendingInteraction']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionPendingInteraction: DisplayRowComponentProps['useSessionPendingInteraction'] = selector => selector(noAttention)

function mount(initial: DisplayPreferences = DEFAULT_DISPLAY) {
  const store = createDisplayRowStore().create()
  store.actions.sync(initial.density, initial.contrast)
  const setDensity = vi.fn()
  const setContrast = vi.fn()
  const props: DisplayRowComponentProps = {
    useSessions: emptySessions(),
    useSessionPendingInteraction,
    usePanelInfo, useResource,
    useWorkspaces: emptyWorkspaces(),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    t: (key: string) => COPY[key] ?? key,
    setDensity,
    setContrast,
  }
  render(<DisplayRow {...props} />)
  return { store, setDensity, setContrast }
}

describe('DisplayRow', () => {
  it('shows the current choices as pressed and routes a click to the matching write', () => {
    const { setDensity, setContrast } = mount({ density: 'compact', contrast: 'high' })
    expect(screen.getByRole('button', { name: 'Compact' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Comfortable' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'High' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Spacious' }))
    expect(setDensity).toHaveBeenCalledWith('spacious')
    fireEvent.click(screen.getByRole('button', { name: 'Normal' }))
    expect(setContrast).toHaveBeenCalledWith('normal')
    fireEvent.click(screen.getByRole('button', { name: 'System' }))
    expect(setContrast).toHaveBeenLastCalledWith('system')
  })

  it('labels each group for assistive technology', () => {
    mount()
    expect(screen.getByRole('group', { name: 'Density' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Contrast' })).toBeTruthy()
  })
})

describe('display controller', () => {
  function memory(initial: string | null = null) {
    const data = new Map<string, string>()
    if (initial !== null) data.set(DISPLAY_STORAGE_KEY, initial)
    return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, data }
  }

  it('applies stored preferences at start and follows every choice on body, in storage, and to the listener', () => {
    const storage = memory(JSON.stringify({ density: 'compact', contrast: 'normal' }))
    const seen: DisplayPreferences[] = []
    const controller = createDisplayController(document.body, (next) => { seen.push(next) }, storage)
    expect(controller.current()).toEqual({ density: 'compact', contrast: 'normal' })
    expect(document.body.getAttribute('data-ta-density')).toBe('compact')
    controller.choose({ density: 'spacious', contrast: 'high' })
    expect(document.body.getAttribute('data-ta-density')).toBe('spacious')
    expect(document.body.getAttribute('data-ta-contrast')).toBe('high')
    expect(JSON.parse(storage.data.get(DISPLAY_STORAGE_KEY) as string)).toEqual({ density: 'spacious', contrast: 'high' })
    expect(seen).toEqual([{ density: 'spacious', contrast: 'high' }])
    controller.dispose()
    expect(document.body.hasAttribute('data-ta-density')).toBe(false)
  })

  it('works without a document: it only keeps and reports the choice', () => {
    const storage = memory()
    const seen: DisplayPreferences[] = []
    const controller = createDisplayController(undefined, (next) => { seen.push(next) }, storage)
    expect(controller.current()).toEqual(DEFAULT_DISPLAY)
    controller.choose({ density: 'compact', contrast: 'system' })
    expect(controller.current().density).toBe('compact')
    expect(seen).toHaveLength(1)
    expect(() => { controller.dispose() }).not.toThrow()
  })

  it('uses the browser storage when none is given', () => {
    localStorage.removeItem(DISPLAY_STORAGE_KEY)
    const controller = createDisplayController(document.body, () => {})
    controller.choose({ density: 'spacious', contrast: 'system' })
    expect(JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY) as string)).toEqual({ density: 'spacious', contrast: 'system' })
    expect(createDisplayController(document.body, () => {}).current()).toEqual({ density: 'spacious', contrast: 'system' })
    localStorage.removeItem(DISPLAY_STORAGE_KEY)
    controller.dispose()
  })
})
