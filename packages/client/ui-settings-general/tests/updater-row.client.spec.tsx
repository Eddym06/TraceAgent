// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { UpdaterRow } from '../src/client/UpdaterRow.tsx'
import type { UpdaterRowProps } from '../src/client/UpdaterRow.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = ((key: string) => (en as Record<string, string>)[key] ?? key) as UpdaterRowProps['t']

/** Answer the row's `GET /_ta/updater` with `payload`. */
function serve(payload: object): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 })))
}

function mount() {
  return render(<UpdaterRow {...({ t } as unknown as UpdaterRowProps)} />)
}

describe('UpdaterRow version', () => {
  it('says which version this installation runs, written like the npm and release-file name', async () => {
    serve({ autoUpdate: true, check: { available: false, currentSha: 'abcdef0123456', currentVersion: '0.1.9' } })
    mount()
    expect((await screen.findByTestId('settings-updater-version')).textContent).toBe('Version v0.1.9')
    expect(screen.getByText('Up to date (abcdef0)')).toBeTruthy()
  })

  it('does not double a leading v, and names the version on offer next to the commit', async () => {
    serve({
      autoUpdate: true,
      check: {
        available: true,
        currentVersion: 'v0.1.9',
        remote: { updateVersion: '0.1.10', commitShort: 'f00ba12' },
      },
    })
    mount()
    expect((await screen.findByTestId('settings-updater-version')).textContent).toBe('Version v0.1.9')
    expect(screen.getByText('Update available · v0.1.10 (f00ba12)')).toBeTruthy()
  })

  it('shows no version line when the host cannot tell', async () => {
    serve({ autoUpdate: true, check: { available: false, currentSha: 'abcdef0123456' } })
    mount()
    await waitFor(() => { expect(screen.getByText('Up to date (abcdef0)')).toBeTruthy() })
    expect(screen.queryByTestId('settings-updater-version')).toBeNull()
  })
})
