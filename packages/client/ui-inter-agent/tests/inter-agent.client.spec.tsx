// @vitest-environment jsdom
import { Context, Service } from '@eddym06/cordis'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@eddym06/traceagent-client-locale/client'
import { SlotRegistry } from '@eddym06/traceagent-client-ui-renderer/client'
import { usePinnedBrowserLanguages } from '@eddym06/traceagent-client-test-runtime'
import { apply, inject, NS } from '../src/client/index.ts'
import { InterAgentAction } from '../src/client/InterAgentAction.tsx'
import type { InterAgentActionProps, InterAgentInjected } from '../src/client/InterAgentAction.tsx'
import { en, type InterAgentLocaleKey } from '../src/client/locales.ts'

usePinnedBrowserLanguages('en-US')
afterEach(cleanup)

const t = ((key: InterAgentLocaleKey, params?: Record<string, string | number>): string =>
  Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    en[key],
  )) as InterAgentActionProps['t']

const LINK = 'http://192.168.1.20:3080/interagent/join/abcdefghijklmnopqrstuvwx'
const OFF = { phase: 'off', members: [] }
const HOSTING = {
  phase: 'hosting',
  link: LINK,
  reach: 'network',
  role: 'leader',
  members: [{ platformId: 'a', label: 'workstation', joinOrdinal: 0, role: 'leader', self: true }],
}

function bench(first: unknown = OFF) {
  const injected = {
    state: vi.fn().mockResolvedValue(first),
    open: vi.fn().mockResolvedValue({ ok: true }),
    close: vi.fn().mockResolvedValue({ ok: true }),
    join: vi.fn().mockResolvedValue({ ok: true }),
  }
  render(<InterAgentAction {...({ t, ...injected } as unknown as InterAgentActionProps)} />)
  return injected
}

describe('InterAgentAction', () => {
  it('opens a popup from the composer icon and generates the link', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    injected.state.mockResolvedValue(HOSTING)
    fireEvent.click(screen.getByRole('button', { name: en.generate }))
    await waitFor(() => { expect(injected.open).toHaveBeenCalledOnce() })
    expect(await screen.findByText(LINK)).toBeTruthy()
    expect(screen.getByText(en.reachNetwork)).toBeTruthy()
    expect(screen.getByText(en.statusHosting)).toBeTruthy()
    expect(screen.getByText('workstation')).toBeTruthy()
  })

  it('warns when the link is reachable only from this machine and stops sharing', async () => {
    const injected = bench({ ...HOSTING, reach: 'local' })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByText(en.reachLocal)).toBeTruthy()
    injected.state.mockResolvedValue(OFF)
    fireEvent.click(screen.getByRole('button', { name: en.stopSharing }))
    await waitFor(() => { expect(injected.close).toHaveBeenCalledOnce() })
    expect(await screen.findByText(en.statusOff)).toBeTruthy()
  })

  it('joins with a pasted link and reports a refusal inline', async () => {
    const injected = bench()
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    fireEvent.click(await screen.findByRole('button', { name: en.tabJoin }))
    const connect = screen.getByRole('button', { name: en.connect })
    expect((connect as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(en.joinLabel), { target: { value: ` ${LINK} ` } })
    injected.join.mockResolvedValueOnce({ ok: false, error: 'the invitation is closed or does not exist' })
    fireEvent.click(connect)
    await waitFor(() => { expect(injected.join).toHaveBeenCalledWith(LINK) })
    expect((await screen.findByRole('alert')).textContent).toBe('Action failed: the invitation is closed or does not exist')
  })

  it('shows the joined state with a way to leave', async () => {
    const injected = bench({
      phase: 'joined',
      role: 'follower',
      members: [
        { platformId: 'h', label: 'server', joinOrdinal: 0, role: 'leader', self: false },
        { platformId: 'me', label: 'laptop', joinOrdinal: 1, role: 'follower', self: true },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: en.trigger }))
    expect(await screen.findByText(en.statusJoined)).toBeTruthy()
    expect(screen.getByText(en.leader)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.leave }))
    await waitFor(() => { expect(injected.close).toHaveBeenCalledOnce() })
  })
})

describe('ui-inter-agent plugin', () => {
  it('declares its services and contributes the composer entry', async () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.interAgentLink'])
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
      getState: vi.fn().mockResolvedValue({ ok: true, value: OFF }),
      openLink: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
      closeLink: vi.fn().mockResolvedValue({ ok: true, value: { ok: true } }),
      joinLink: vi.fn().mockResolvedValue({ ok: false, error: { code: 'REMOTE_ERROR', message: 'nope' } }),
    }
    ctx.provide('remote.interAgentLink', remote)
    const slots = ctx.get('slots') as SlotRegistry
    slots.register({
      name: 'root',
      children: { 'conversation.input.left': { kind: 'list', scope: 'root' } },
    } as never, () => null)
    await ctx.plugin({ inject: [...inject], apply }).await()

    const entry = slots.entries('conversation.input.left')[0]!
    expect(entry.component).toBe(InterAgentAction)
    expect(entry.locale).toBe(NS)
    const injected = (entry.inject as unknown as () => InterAgentInjected)()
    await expect(injected.state()).resolves.toEqual(OFF)
    await injected.open()
    await injected.close()
    await expect(injected.join(LINK)).rejects.toThrow('interAgentLink.joinLink failed: REMOTE_ERROR: nope')
    expect(remote.joinLink).toHaveBeenCalledWith({ link: LINK })
    await ctx.fiber.dispose()
  })
})
