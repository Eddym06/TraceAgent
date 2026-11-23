import { describe, expect, it } from 'vitest'
import {
  desktopReceivesInput, probeDesktopReachability, sampleDesktopReachability,
} from '../src/desktop.ts'
import type { DesktopProbeBindings } from '../src/desktop.ts'

/** Bindings reporting one sampled desktop pair. */
function bindings(own: string | null, input: string | null): DesktopProbeBindings {
  return { ownDesktopName: () => own, inputDesktopName: () => input }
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
    expect(sampleDesktopReachability({ ownDesktopName: name, inputDesktopName: name }, 'linux')).toBe(true)
    expect(sampled).toBe(false)
  })

  it('compares the process desktop with the input desktop on Windows', () => {
    expect(sampleDesktopReachability(bindings('Default', 'Default'), 'win32')).toBe(true)
    // An isolated agent desktop: the chooser would open where no operator can answer it.
    expect(sampleDesktopReachability(bindings('exebox-CC3IJH4J6PEI6YW7SE6P73VBM2', 'Default'), 'win32')).toBe(false)
  })

  it('treats a failed native sample as unreachable', () => {
    const failing: DesktopProbeBindings = {
      ownDesktopName: () => { throw new Error('koffi unavailable') },
      inputDesktopName: () => 'Default',
    }
    expect(sampleDesktopReachability(failing, 'win32')).toBe(false)
    expect(sampleDesktopReachability(bindings(null, 'Default'), 'win32')).toBe(false)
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
    await expect(probeDesktopReachability('win32', async () => bindings('exebox-1', 'Default'))).resolves.toBe(false)
  })
})
