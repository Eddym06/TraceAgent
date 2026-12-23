// @vitest-environment jsdom
/** The Settings section: what it lists, and the two presses a deletion takes. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { EnvyClockEntryInfo } from '@eddym06/traceagent-envyclock/types'
import { EnvyClockSection } from '../src/client/EnvyClockSection.tsx'
import type { EnvyClockSectionProps } from '../src/client/EnvyClockSection.tsx'

afterEach(cleanup)

const ENTRY: EnvyClockEntryInfo = {
  name: 'API_KEY', scope: 'global', label: 'API key', purpose: 'Opens it.', hosts: ['api.example.com'], commands: 'ask',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
}
const LOCAL: EnvyClockEntryInfo = { ...ENTRY, name: 'LOCAL', label: 'Local', scope: 'workspace', workspace: '/work', hosts: [], commands: 'allow' }

function mount(list: EnvyClockSectionProps['list'], remove: EnvyClockSectionProps['remove'] = vi.fn(async () => {})): typeof remove {
  const t = (key: string, params: Record<string, string> = {}): string => [key, ...Object.values(params)].join(':')
  render(<EnvyClockSection {...({ list, remove, t } as unknown as EnvyClockSectionProps)} />)
  return remove
}

const press = (name: string): void => { fireEvent.click(screen.getByRole('button', { name })) }

describe('EnvyClockSection', () => {
  it('lists what is stored and how it may be used', async () => {
    mount(async () => ({ protection: 'windows-account', entries: [ENTRY, LOCAL] }))
    expect(screen.getByText('loading')).toBeTruthy()
    await screen.findByText('API key')
    expect(screen.getByText(/^scopeGlobal · hosts api\.example\.com · updated:/)).toBeTruthy()
    expect(screen.getByText(/^\/work · noHosts · updated:/)).toBeTruthy()
    expect(screen.getByText('commandsAsk')).toBeTruthy()
    expect(screen.getByText('commandsAllow')).toBeTruthy()
    expect(screen.getByText('protectionWindows')).toBeTruthy()
  })

  it('says when nothing is stored', async () => {
    mount(async () => ({ protection: 'key-file', entries: [] }))
    await screen.findByText('empty')
    expect(screen.getByText('protectionFile')).toBeTruthy()
  })

  it('offers a retry when the vault cannot be read', async () => {
    const list = vi.fn<EnvyClockSectionProps['list']>()
      .mockRejectedValueOnce(new Error('damaged'))
      // oxlint-disable-next-line prefer-promise-reject-errors -- a transport may reject with anything
      .mockImplementationOnce(() => Promise.reject('offline'))
      .mockResolvedValue({ protection: 'key-file', entries: [] })
    mount(list)
    expect((await screen.findByRole('alert')).textContent).toContain('loadError:damaged')
    press('retry')
    await screen.findByText(/loadError:offline/)
    press('retry')
    await screen.findByText('empty')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('deletes on the second press and lists again', async () => {
    const list = vi.fn<EnvyClockSectionProps['list']>()
      .mockResolvedValueOnce({ protection: 'key-file', entries: [ENTRY, LOCAL] })
      .mockResolvedValue({ protection: 'key-file', entries: [ENTRY] })
    const remove = mount(list)
    await screen.findByText('Local')
    press('delete LOCAL')
    expect(remove).not.toHaveBeenCalled()
    press('deleteConfirm LOCAL')
    expect(remove).toHaveBeenCalledExactlyOnceWith({ name: 'LOCAL', scope: 'workspace', workspace: '/work' })
    await waitFor(() => { expect(screen.queryByText('Local')).toBeNull() })
  })

  it('forgets a first press when the focus leaves, and reports a failed deletion', async () => {
    const remove = vi.fn(async () => { throw new Error('locked') })
    mount(async () => ({ protection: 'key-file', entries: [ENTRY] }), remove)
    await screen.findByText('API key')
    press('delete API_KEY')
    fireEvent.blur(screen.getByRole('button', { name: 'deleteConfirm API_KEY' }))
    press('delete API_KEY')
    press('deleteConfirm API_KEY')
    expect((await screen.findByRole('alert')).textContent).toBe('deleteError:locked')
    expect(remove).toHaveBeenCalledExactlyOnceWith({ name: 'API_KEY', scope: 'global' })
    expect(screen.getByRole('button', { name: 'delete API_KEY' })).toBeTruthy()
  })
})
