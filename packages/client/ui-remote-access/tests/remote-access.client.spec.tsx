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
import type { RemoteAccessState, RemotePairing, TailnetState } from '@eddym06/traceagent-api-remotes/client'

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
const URL_TAILNET = 'https://studio.tail0000.ts.net'
const ANA = { id: 'fd0a', account: 'ana@example.com', tailnet: 'ana@example.com', current: true }
const WORK = { id: 'cd71', account: 'ana@github', tailnet: 'ana.github', current: false }
const READY: TailnetState = {
  phase: 'ready', account: { login: ANA.account, tailnet: ANA.tailnet }, device: 'studio.tail0000.ts.net',
  accounts: [ANA], phones: [], httpsReady: true,
}
const EMPTY: RemoteAccessState = {
  reach: 'local',
  baseUrl: 'http://127.0.0.1:3080',
  devices: [],
  tunnel: { status: 'off' },
  tunnelAvailable: true,
  tailnet: READY,
}
const PAIRED: RemoteAccessState = { ...EMPTY, reach: 'network', devices: [PHONE.device] }
const TUNNELED: RemoteAccessState = { ...PAIRED, reach: 'network', tunnel: { status: 'on', url: TUNNEL_URL } }

function bench(first: RemoteAccessState = EMPTY) {
  const injected = {
    state: vi.fn().mockResolvedValue(first),
    pair: vi.fn().mockResolvedValue({ ok: true, pairing: PHONE }),
    revoke: vi.fn().mockResolvedValue({ ok: true }),
    tailnet: vi.fn().mockResolvedValue({ ok: true }),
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
    expect(screen.getByText(en.noDevices)).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox', { name: en.labelField }), { target: { value: ' My phone ' } })
    injected.state.mockResolvedValue(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    await waitFor(() => { expect(injected.pair).toHaveBeenCalledWith('My phone', 'tailscale') })
    expect(await screen.findByText(LINK)).toBeTruthy()
    expect(screen.getByText(en.linkHint)).toBeTruthy()
    expect(screen.getByText(en.statusPaired)).toBeTruthy()
    expect(screen.getByText(en.tailnetHint)).toBeTruthy()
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
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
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

  it('offers the temporary tunnel as another way and says its address changes', async () => {
    const injected = bench(PAIRED)
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    injected.state.mockResolvedValue(TUNNELED)
    fireEvent.click(await screen.findByRole('button', { name: en.tunnelCreate }))
    expect(await screen.findByText(en.tunnelActive.replace('{url}', TUNNEL_URL))).toBeTruthy()
    expect(injected.pair).toHaveBeenCalledWith('', 'tunnel')
    expect(screen.getByText(en.tunnelHint)).toBeTruthy()
  })

  it('reports a tunnel that could not start, and a build without one', async () => {
    bench({ ...EMPTY, tunnelAvailable: false, tunnel: { status: 'error', error: 'cloudflared is not on PATH' } })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByText(en.tunnelError.replace('{reason}', 'cloudflared is not on PATH'))).toBeTruthy()
    expect(screen.getByText(en.tunnelUnavailable)).toBeTruthy()
    expect(screen.queryByRole('button', { name: en.tunnelCreate })).toBeNull()
  })

  it('creates a link on an address the server already has', async () => {
    const injected = bench({ ...EMPTY, reach: 'network', baseUrl: 'https://pc.example' })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    fireEvent.click(await screen.findByRole('button', { name: en.directCreate }))
    await waitFor(() => { expect(injected.pair).toHaveBeenCalledWith('', 'direct') })
    expect(await screen.findByText(en.directHint)).toBeTruthy()
  })
})

describe('RemoteAccessAction Tailscale steps', () => {
  const show = (tailnet: Partial<TailnetState>, over: Partial<RemoteAccessState> = {}) => {
    const injected = bench({ ...EMPTY, ...over, tailnet: { ...READY, ...tailnet } })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    return injected
  }
  const bare = { account: undefined, device: undefined, accounts: [] } as unknown as Partial<TailnetState>

  it.each([
    ['unavailable', en.phaseUnavailable],
    ['not-installed', en.phaseNotInstalled],
    ['not-running', en.phaseNotRunning],
    ['needs-login', en.phaseNeedsLogin],
    ['needs-approval', en.phaseNeedsApproval],
    ['stopped', en.phaseStopped],
    ['starting', en.phaseStarting],
    ['dns-off', en.phaseDnsOff],
    ['error', en.phaseError],
  ] as const)('explains %s and holds the later steps', async (phase, text) => {
    show({ ...bare, phase })
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.getByText(en.stepPhoneLater)).toBeTruthy()
    expect(screen.getByText(en.stepOpenLater)).toBeTruthy()
  })

  it('signs in, switches and connects from the first step', async () => {
    const injected = show({ ...bare, phase: 'needs-login', accounts: [{ ...WORK }] })
    fireEvent.click(await screen.findByRole('button', { name: en.signIn }))
    await waitFor(() => { expect(injected.tailnet).toHaveBeenCalledWith({ action: 'sign-in' }) })
    await waitFor(() => { expect(screen.getByRole('button', { name: /ana@github/u })).toHaveProperty('disabled', false) })
    fireEvent.click(screen.getByRole('button', { name: /ana@github/u }))
    await waitFor(() => { expect(injected.tailnet).toHaveBeenCalledWith({ action: 'switch', account: 'cd71' }) })
    cleanup()
    const stopped = show({ phase: 'stopped' })
    stopped.tailnet.mockReturnValue(new Promise(() => {}))
    fireEvent.click(await screen.findByRole('button', { name: en.connect }))
    expect(await screen.findByRole('button', { name: en.working })).toBeTruthy()
  })

  it('opens the page Tailscale waits on and can give up', async () => {
    const injected = show({ ...bare, phase: 'needs-login', pending: { action: 'sign-in', url: 'https://login.tailscale.com/a/x' } })
    expect((await screen.findByRole('link', { name: en.openSignInPage })).getAttribute('href'))
      .toBe('https://login.tailscale.com/a/x')
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    await waitFor(() => { expect(injected.tailnet).toHaveBeenCalledWith({ action: 'cancel' }) })
    cleanup()
    show({ ...bare, phase: 'stopped', pending: { action: 'connect' } })
    expect(await screen.findByText(en.waitingLink)).toBeTruthy()
  })

  it('asks for HTTPS in the last step', async () => {
    show({ httpsReady: false, pending: { action: 'enable-https', url: 'https://login.tailscale.com/f/serve?node=n' } })
    expect(await screen.findByRole('link', { name: en.openHttpsPage })).toBeTruthy()
    // The pairing controls wait until the permission is given.
    expect(screen.queryByRole('button', { name: en.generate })).toBeNull()
    expect(screen.getByText(ANA.account)).toBeTruthy()
    cleanup()
    show({ httpsReady: false })
    expect(await screen.findByText(en.httpsFirstTime)).toBeTruthy()
  })

  it('changes account, adds one, and signs out', async () => {
    const injected = show({ accounts: [ANA, WORK] })
    const open = async (): Promise<void> => {
      const toggle = await screen.findByRole('button', { name: en.changeAccount })
      await waitFor(() => { expect(toggle.getAttribute('aria-expanded')).toBe('false') })
      fireEvent.click(toggle)
      expect(screen.getByText(en.changeAccountWarning)).toBeTruthy()
    }
    for (const [name, input] of [
      [/Use ana@github/u, { action: 'switch', account: 'cd71' }],
      [en.addAccount, { action: 'sign-in' }],
      [en.signOut, { action: 'sign-out' }],
    ] as const) {
      await open()
      await waitFor(() => { expect(screen.getByRole('button', { name })).toHaveProperty('disabled', false) })
      fireEvent.click(screen.getByRole('button', { name }))
      await waitFor(() => { expect(injected.tailnet).toHaveBeenCalledWith(input) })
    }
  })

  it('lists the phones the tailnet has', async () => {
    show({ phones: [{ name: 'pixel', os: 'android', online: true }, { name: 'ipad', os: 'ios', online: false }] })
    expect(await screen.findByText('pixel')).toBeTruthy()
    expect(screen.getByText(en.phoneOnline)).toBeTruthy()
    expect(screen.getByText(en.phoneOffline)).toBeTruthy()
  })

  it('says how to add a phone, and lights the path once published', async () => {
    show({ phase: 'published', url: URL_TAILNET, httpsReady: false })
    expect(await screen.findByText(en.phoneInstall.replace('{account}', ANA.account))).toBeTruthy()
    expect(screen.getByText(en.statusPublished)).toBeTruthy()
    expect(screen.queryByText(en.httpsFirstTime)).toBeNull()
    expect(document.querySelector('[data-live]')).not.toBeNull()
    cleanup()
    show({ account: undefined } as unknown as Partial<TailnetState>)
    expect(await screen.findByText(en.phoneInstall.replace('{account}', '').replace('  ', ' '))).toBeTruthy()
  })

  it('offers to take over a busy port and words each refusal', async () => {
    const injected = show({ phase: 'port-taken', error: 'boom' })
    expect(await screen.findByText(en.portTaken)).toBeTruthy()
    expect(screen.getByText(en.tailscaleSaid.replace('{reason}', 'boom'))).toBeTruthy()
    for (const [result, text] of [
      [{ ok: false, error: 'x', code: 'port-taken' }, en.portTaken],
      [{ ok: false, error: 'x', code: 'not-ready' }, en.refusedNotReady],
      [{ ok: false, error: 'raw', code: 'failed' }, 'Action failed: raw'],
    ] as const) {
      injected.tailnet.mockResolvedValueOnce(result)
      await waitFor(() => { expect(screen.getByRole('button', { name: en.replacePort })).toHaveProperty('disabled', false) })
      fireEvent.click(screen.getByRole('button', { name: en.replacePort }))
      await waitFor(() => { expect(screen.getByRole('alert', { description: '' }).textContent).toBeTruthy() })
      await waitFor(() => { expect(screen.getAllByText(text).length).toBeGreaterThan(0) })
    }
    injected.tailnet.mockResolvedValueOnce({ ok: false, error: 'x', code: 'pending' })
    await waitFor(() => { expect(screen.getByRole('button', { name: en.replacePort })).toHaveProperty('disabled', false) })
    fireEvent.click(screen.getByRole('button', { name: en.replacePort }))
    await waitFor(() => { expect(screen.queryByText('Action failed: raw')).toBeNull() })
    injected.tailnet.mockRejectedValueOnce(new Error('offline'))
    await waitFor(() => { expect(screen.getByRole('button', { name: en.replacePort })).toHaveProperty('disabled', false) })
    fireEvent.click(screen.getByRole('button', { name: en.replacePort }))
    expect(await screen.findByText('Action failed: offline')).toBeTruthy()
  })

  it('leaves a pending pairing to its own panel', async () => {
    const injected = show({})
    injected.pair.mockResolvedValueOnce({ ok: false, error: 'x', code: 'pending' })
    fireEvent.click(await screen.findByRole('button', { name: en.generate }))
    await waitFor(() => { expect(screen.getByRole('button', { name: en.generate })).toHaveProperty('disabled', false) })
    expect(screen.queryByRole('alert')).toBeNull()
    injected.pair.mockResolvedValueOnce({ ok: false, error: 'x', code: 'not-ready' })
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    expect(await screen.findByText(en.refusedNotReady)).toBeTruthy()
    injected.pair.mockReturnValue(new Promise(() => {}))
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    expect(await screen.findByRole('button', { name: en.generating })).toBeTruthy()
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
      tailnetAction: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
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
    await expect(injected.pair('My phone', 'tailscale')).resolves.toEqual({ ok: true, pairing: PHONE })
    await expect(injected.revoke('d1')).resolves.toEqual({ ok: true })
    expect(remote.getState).toHaveBeenCalledWith({ baseUrl: globalThis.location.origin })
    expect(remote.pairDevice).toHaveBeenCalledWith({ label: 'My phone', via: 'tailscale', baseUrl: globalThis.location.origin })
    expect(remote.revokeDevice).toHaveBeenCalledWith({ id: 'd1' })

    remote.getState.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.state()).rejects.toThrow('remoteAccess.getState failed: REMOTE_ERROR: nope')
    remote.pairDevice.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.pair('x', 'tailscale')).rejects.toThrow('remoteAccess.pairDevice failed: REMOTE_ERROR: nope')
    remote.revokeDevice.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.revoke('x')).rejects.toThrow('remoteAccess.revokeDevice failed: REMOTE_ERROR: nope')
    await expect(injected.tailnet({ action: 'connect' })).resolves.toEqual({ ok: true })
    remote.tailnetAction.mockResolvedValueOnce({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } })
    await expect(injected.tailnet({ action: 'connect' })).rejects.toThrow('remoteAccess.tailnetAction failed: REMOTE_ERROR: nope')
    await ctx.fiber.dispose()
  })
})
