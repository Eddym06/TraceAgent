import { describe, expect, it, vi } from 'vitest'
import {
  desktopReceivesInput, probeDesktopReachability, sampleDesktopReachability,
} from '../src/desktop.ts'
import type { DesktopProbeBindings } from '../src/desktop.ts'

/** Bindings reporting one sampled desktop pair and whether the input desktop opens. */
function bindings(own: string | null, input: string | null, canOpen = false): DesktopProbeBindings {
  return {
    ownDesktopName: () => own,
    inputDesktopName: () => input,
    canOpenInputDesktop: () => canOpen,
  }
}

describe('desktopReceivesInput', () => {
  it('accepts only matching, resolved desktop names', () => {
    expect(desktopReceivesInput({ own: 'Default', input: 'Default' })).toBe(true)
    expect(desktopReceivesInput({ own: 'exebox-1', input: 'Default' })).toBe(false)
    expect(desktopReceivesInput({ own: null, input: 'Default' })).toBe(false)
    expect(desktopReceivesInput({ own: 'Default', input: null })).toBe(false)
  })
})

describe('sampleDesktopReachability', () => {
  it('assumes a reachable display off Windows without sampling bindings', () => {
    let sampled = false
    const name = (): string => { sampled = true; return 'exebox-1' }
    expect(sampleDesktopReachability({
      ownDesktopName: name,
      inputDesktopName: name,
      canOpenInputDesktop: () => { sampled = true; return true },
    }, 'linux')).toBe(true)
    expect(sampled).toBe(false)
  })

  it('accepts the operator desktop without asking to open it', () => {
    const canOpen = vi.fn(() => true)
    expect(sampleDesktopReachability({ ...bindings('Default', 'Default'), canOpenInputDesktop: canOpen }, 'win32')).toBe(true)
    expect(canOpen).not.toHaveBeenCalled()
  })

  it('accepts another desktop the dialog thread can be assigned to', () => {
    // An agent sandbox desktop: the chooser moves onto the input desktop before it opens.
    expect(sampleDesktopReachability(bindings('exebox-CC3IJH4J6PEI6YW7SE6P73VBM2', 'Default', true), 'win32')).toBe(true)
  })

  it('refuses a desktop whose input desktop cannot be opened', () => {
    expect(sampleDesktopReachability(bindings('exebox-1', 'Default', false), 'win32')).toBe(false)
    // A name that cannot be read says nothing about reachability either way.
    expect(sampleDesktopReachability(bindings(null, 'Default', false), 'win32')).toBe(false)
    expect(sampleDesktopReachability(bindings('exebox-1', null, false), 'win32')).toBe(false)
  })

  it('still reaches the operator from an unnameable desktop when the input desktop opens', () => {
    expect(sampleDesktopReachability(bindings(null, null, true), 'win32')).toBe(true)
  })

  it('treats a failed native sample as unreachable', () => {
    const failing: DesktopProbeBindings = {
      ownDesktopName: () => { throw new Error('koffi unavailable') },
      inputDesktopName: () => 'Default',
      canOpenInputDesktop: () => true,
    }
    expect(sampleDesktopReachability(failing, 'win32')).toBe(false)
  })
})

describe('probeDesktopReachability', () => {
  it('reports a reachable display off Windows without loading native bindings', async () => {
    let loaded = false
    const load = (): Promise<DesktopProbeBindings> => {
      loaded = true
      return Promise.resolve(bindings('exebox-1', 'Default'))
    }
    await expect(probeDesktopReachability('darwin', load)).resolves.toBe(true)
    expect(loaded).toBe(false)
  })

  it('samples the loaded bindings on Windows', async () => {
    await expect(probeDesktopReachability('win32', async () => bindings('Default', 'Default'))).resolves.toBe(true)
    await expect(probeDesktopReachability('win32', async () => bindings('exebox-1', 'Default', true))).resolves.toBe(true)
    await expect(probeDesktopReachability('win32', async () => bindings('exebox-1', 'Default', false))).resolves.toBe(false)
  })
})
