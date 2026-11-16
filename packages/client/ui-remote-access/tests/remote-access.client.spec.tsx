// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { apply as applyHost } from '../src/index.ts'
import { apply, inject, NS } from '../src/client/index.ts'
import { RemoteAccessAction } from '../src/client/RemoteAccessAction.tsx'
import type { RemoteAccessActionProps, RemoteAccessInjected } from '../src/client/RemoteAccessAction.tsx'
import { en, type RemoteAccessLocaleKey } from '../src/client/locales.ts'
import type { RemoteAccessState, RemotePairing } from '@eddym06/traceagent-api-remotes/client'

usePinnedBrowserLanguages('en-US')
afterEach(cleanup)

const t = ((key: RemoteAccessLocaleKey, params?: Record<string, string | number>): string =>
  Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    en[key],
  )) as RemoteAccessActionProps['t']

const LINK = 'http://127.0.0.1:3080/?token=device-token'
const PHONE: RemotePairing = {
  device: { id: 'd1', label: 'My phone', createdAt: Date.UTC(2026, 10, 10) },
  url: LINK,
}
const TUNNEL_URL = 'https://quiet-lab.trycloudflare.com'
const EMPTY: RemoteAccessState = {
  reach: 'local',
  baseUrl: 'http://127.0.0.1:3080',
  devices: [],
  tunnel: { status: 'off' },
  tunnelAvailable: true,
}
const PAIRED: RemoteAccessState = { ...EMPTY, reach: 'network', devices: [PHONE.device] }
const TUNNELED: RemoteAccessState = { ...PAIRED, reach: 'network', tunnel: { status: 'on', url: TUNNEL_URL } }

function bench(first: RemoteAccessState = EMPTY) {
  const injected = {
    state: vi.fn().mockResolvedValue(first),
    pair: vi.fn().mockResolvedValue({ ok: true, pairing: PHONE }),
    revoke: vi.fn().mockResolvedValue({ ok: true }),
    startTunnel: vi.fn().mockResolvedValue({ ok: true, tunnel: TUNNELED.tunnel }),
    stopTunnel: vi.fn().mockResolvedValue({ ok: true, tunnel: { status: 'off' } }),
  }
  render(<RemoteAccessAction {...({ t, ...injected } as unknown as RemoteAccessActionProps)} />)
  return injected
}

describe('RemoteAccessAction', () => {
  it('opens the popup from the composer icon and creates a pairing link', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText(en.statusOff)).toBeTruthy()
    expect(screen.getByText(en.reachLocal)).toBeTruthy()
    expect(screen.getByText(en.noDevices)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(en.labelField), { target: { value: ' My phone ' } })
    injected.state.mockResolvedValue(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    await waitFor(() => { expect(injected.pair).toHaveBeenCalledWith('My phone') })
    expect(await screen.findByText(LINK)).toBeTruthy()
    expect(screen.getByText(en.linkHint)).toBeTruthy()
    expect(screen.getByText(en.statusPaired)).toBeTruthy()
    expect(screen.getByText(en.reachNetwork)).toBeTruthy()
    expect(screen.getByText('My phone')).toBeTruthy()
    expect(document.querySelector('[data-pairing-qr]')).not.toBeNull()
    expect(screen.getByText(en.pairedAt.replace('{date}', new Date(PHONE.device.createdAt).toLocaleDateString())))
      .toBeTruthy()
  })

  it('reports a refused pairing and a thrown failure inline', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    injected.pair.mockResolvedValueOnce({ ok: false, error: 'the device record could not be saved' })
    fireEvent.click(await screen.findByRole('button', { name: en.generate }))
    expect((await screen.findByRole('alert')).textContent)
      .toBe('Action failed: the device record could not be saved')

    injected.pair.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Action failed: offline') })

    injected.pair.mockRejectedValueOnce('not an error')
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Action failed: not an error') })
  })

  it('revokes a device and reports both refusal and failure', async () => {
    const injected = bench(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    injected.state.mockResolvedValue(EMPTY)
    fireEvent.click(await screen.findByRole('button', { name: en.revoke }))
    await waitFor(() => { expect(injected.revoke).toHaveBeenCalledWith('d1') })
    expect(await screen.findByText(en.noDevices)).toBeTruthy()

    // Reopening reloads the roster, so the second phase starts from the paired view.
    fireEvent.click(screen.getByRole('button', { name: en.close }))
    injected.state.mockResolvedValue(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    const revoke = await screen.findByRole('button', { name: en.revoke })

    injected.revoke.mockResolvedValueOnce({ ok: false, error: 'unknown device' })
    fireEvent.click(revoke)
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Action failed: unknown device') })

    injected.revoke.mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: en.revoke }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Action failed: denied') })

    injected.revoke.mockRejectedValueOnce('denied too')
    fireEvent.click(screen.getByRole('button', { name: en.revoke }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('Action failed: denied too') })
  })

  it('refreshes the roster while the popup stays open', async () => {
    vi.useFakeTimers()
    try {
      const injected = bench(PAIRED)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByRole('button', { name: en.trigger }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const before = injected.state.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(injected.state.mock.calls.length).toBeGreaterThan(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes on Escape', async () => {
    bench(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('hides a revoked device link', async () => {
    const injected = bench(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    fireEvent.click(await screen.findByRole('button', { name: en.generate }))
    await screen.findByText(LINK)
    injected.state.mockResolvedValue(EMPTY)
    fireEvent.click(screen.getByRole('button', { name: en.revoke }))
    await waitFor(() => { expect(screen.queryByText(LINK)).toBeNull() })
    expect(document.querySelector('[data-pairing-qr]')).toBeNull()
  })

  it('shows the unavailable notice when the roster cannot be read', async () => {
    const injected = bench()
    injected.state.mockRejectedValue(new Error('no transport'))
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByText(en.unavailable)).toBeTruthy()
  })

  it('copies the link once per confirmation window', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    fireEvent.click(await screen.findByRole('button', { name: en.generate }))
    await screen.findByText(LINK)
    fireEvent.click(screen.getByRole('button', { name: en.copy }))
    expect(await screen.findByRole('button', { name: en.copied })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.copied }))
    expect(writeText).toHaveBeenCalledTimes(1)
    // The confirmation window is one second; the label returns afterwards.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: en.copy })).toBeTruthy()
    }, { timeout: 2500 })
  })

  it('keeps the copy label when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    fireEvent.click(await screen.findByRole('button', { name: en.generate }))
    await screen.findByText(LINK)
    fireEvent.click(screen.getByRole('button', { name: en.copy }))
    await Promise.resolve()
    expect(screen.getByRole('button', { name: en.copy })).toBeTruthy()
  })

  it('turns the public tunnel on and off from the popup', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    const toggle = await screen.findByRole('switch', { name: en.tunnelTitle })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(en.tunnelOff)).toBeTruthy()
    expect(screen.getByText(en.tunnelHint)).toBeTruthy()

    injected.state.mockResolvedValue(TUNNELED)
    fireEvent.click(toggle)
    await waitFor(() => { expect(injected.startTunnel).toHaveBeenCalledTimes(1) })
    expect(await screen.findByText(TUNNEL_URL)).toBeTruthy()
    expect(screen.getByText(en.tunnelOn)).toBeTruthy()
    expect(screen.getByText(en.tunnelExposed)).toBeTruthy()
    expect(screen.getByRole('switch', { name: en.tunnelTitle }).getAttribute('aria-checked')).toBe('true')

    injected.state.mockResolvedValue(EMPTY)
    fireEvent.click(screen.getByRole('switch', { name: en.tunnelTitle }))
    await waitFor(() => { expect(injected.stopTunnel).toHaveBeenCalledTimes(1) })
    expect(await screen.findByText(en.tunnelOff)).toBeTruthy()
    expect(screen.queryByText(TUNNEL_URL)).toBeNull()
  })

  it('reports a tunnel that could not start in its own line', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    injected.startTunnel.mockRejectedValueOnce(new Error('cloudflared is not on PATH'))
    injected.state.mockResolvedValue({
      ...EMPTY,
      tunnel: { status: 'error', error: 'cloudflared is not on PATH' },
    })
    fireEvent.click(await screen.findByRole('switch', { name: en.tunnelTitle }))
    expect(await screen.findByText(en.tunnelFailed.replace('{reason}', 'cloudflared is not on PATH'))).toBeTruthy()
    expect(screen.getByRole('switch', { name: en.tunnelTitle }).getAttribute('aria-checked')).toBe('false')
  })

  it('disables the switch when the build cannot open a tunnel', async () => {
    bench({ ...EMPTY, tunnelAvailable: false })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    const toggle = await screen.findByRole('switch', { name: en.tunnelTitle })
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(en.tunnelUnavailable)).toBeTruthy()
  })
})

describe('ui-remote-access plugin', () => {
  it('mounts the host half with no behaviour of its own', () => {
    expect(() => { applyHost() }).not.toThrow()
  })

  it('declares its services and contributes the composer entry', async () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.remoteAccess'])
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    class RemoteService extends Service {
      constructor(serviceCtx: Context) {
        super(serviceCtx, 'remote')
      }
    }
    new RemoteService(ctx)
    const remote = {
      getState: vi.fn().mockResolvedValue({ ok: true, value: EMPTY }),
      pairDevice: vi.fn().mockResolvedValue({ ok: true, value: { ok: true, pairing: PHONE } }),
      revokeDevice: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
      startTunnel: vi.fn().mockResolvedValue({ ok: true, value: { ok: true, tunnel: TUNNELED.tunnel } }),
      stopTunnel: vi.fn().mockResolvedValue({ ok: true, value: { ok: true, tunnel: { status: 'off' } } }),
    }
    ctx.provide('remote.remoteAccess', remote)
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({
      name: 'root',
      children: { 'conversation.input.left': { kind: 'list', scope: 'root' } },
    } as never, () => null)
    await ctx.plugin({ inject: [...inject], apply }).await()

    const entry = slots.entries('conversation.input.left')[0]!
    expect(entry.component).toBe(RemoteAccessAction)
    expect(entry.locale).toBe(NS)
    const injected = (entry.inject as unknown as () => RemoteAccessInjected)()
    await expect(injected.state()).resolves.toEqual(EMPTY)
    await expect(injected.pair('My phone')).resolves.toEqual({ ok: true, pairing: PHONE })
    await expect(injected.revoke('d1')).resolves.toEqual({ ok: true })
    await expect(injected.startTunnel()).resolves.toEqual({ ok: true, tunnel: TUNNELED.tunnel })
    await expect(injected.stopTunnel()).resolves.toEqual({ ok: true, tunnel: { status: 'off' } })
    expect(remote.getState).toHaveBeenCalledWith({ baseUrl: globalThis.location.origin })
    expect(remote.pairDevice).toHaveBeenCalledWith({ label: 'My phone', baseUrl: globalThis.location.origin })
    expect(remote.revokeDevice).toHaveBeenCalledWith({ id: 'd1' })
    expect(remote.startTunnel).toHaveBeenCalledWith()
    expect(remote.stopTunnel).toHaveBeenCalledWith()

    remote.getState.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.state()).rejects.toThrow('remoteAccess.getState failed: REMOTE_ERROR: nope')
    remote.pairDevice.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.pair('x')).rejects.toThrow('remoteAccess.pairDevice failed: REMOTE_ERROR: nope')
    remote.revokeDevice.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.revoke('x')).rejects.toThrow('remoteAccess.revokeDevice failed: REMOTE_ERROR: nope')
    remote.startTunnel.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.startTunnel()).rejects.toThrow('remoteAccess.startTunnel failed: REMOTE_ERROR: nope')
    remote.stopTunnel.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.stopTunnel()).rejects.toThrow('remoteAccess.stopTunnel failed: REMOTE_ERROR: nope')
    await ctx.fiber.dispose()
  })
})
