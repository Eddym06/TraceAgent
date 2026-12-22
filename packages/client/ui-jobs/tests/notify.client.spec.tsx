// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@eddym06/traceagent-client-test-runtime'
import { notify } from '../src/client/notify.ts'
import { NotifyChip, type NotifyChipProps } from '../src/client/NotifyChip.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function stubNotification(permission: NotificationPermission, throws = false) {
  const made = vi.fn()
  class Fake {
    static permission = permission
    static requestPermission = vi.fn(async (): Promise<NotificationPermission> => 'granted')
    constructor(title: string, options: NotificationOptions) {
      if (throws) throw new TypeError('Illegal constructor')
      made(title, options)
    }
  }
  vi.stubGlobal('Notification', Fake)
  return { made, Fake }
}

const OPTIONS = { body: 'done', tag: 't1' }

describe('notify', () => {
  it('stays silent without the API or the permission', () => {
    vi.stubGlobal('Notification', undefined)
    expect(() => { notify('TraceAgent', OPTIONS) }).not.toThrow()
    const { made } = stubNotification('denied')
    notify('TraceAgent', OPTIONS)
    expect(made).not.toHaveBeenCalled()
  })

  it('swallows a browser that refuses the constructor', () => {
    stubNotification('granted', true)
    vi.stubGlobal('navigator', {})
    expect(() => { notify('TraceAgent', OPTIONS) }).not.toThrow()
  })

  it('goes through the service worker when one is registered, as phones require', async () => {
    const { made } = stubNotification('granted')
    const showNotification = vi.fn(async () => {})
    const getRegistration = vi.fn(async (): Promise<unknown> => ({ showNotification }))
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration } })
    notify('TraceAgent', OPTIONS)
    await waitFor(() => { expect(showNotification).toHaveBeenCalledWith('TraceAgent', { ...OPTIONS, icon: '/icon-192.png' }) })
    expect(made).not.toHaveBeenCalled()

    getRegistration.mockResolvedValueOnce(undefined)
    notify('TraceAgent', OPTIONS)
    await waitFor(() => { expect(made).toHaveBeenCalledTimes(1) })
    getRegistration.mockRejectedValueOnce(new Error('no worker'))
    notify('TraceAgent', OPTIONS)
    await waitFor(() => { expect(made).toHaveBeenCalledTimes(2) })
  })
})

describe('NotifyChip', () => {
  const chip = () => render(<NotifyChip {...{ t: makeTranslate(en) } as unknown as NotifyChipProps} />)

  it('asks on a tap and leaves once answered', async () => {
    const { Fake } = stubNotification('default')
    chip()
    fireEvent.click(screen.getByRole('button', { name: en['notify.enable'] }))
    expect(Fake.requestPermission).toHaveBeenCalled()
    await waitFor(() => { expect(screen.queryByRole('button')).toBeNull() })
  })

  it('draws nothing when answered already or unsupported', () => {
    stubNotification('granted')
    chip()
    expect(screen.queryByRole('button')).toBeNull()
    vi.stubGlobal('Notification', undefined)
    chip()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
