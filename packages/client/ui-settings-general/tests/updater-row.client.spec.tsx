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

describe('UpdaterRow download progress', () => {
  it('shows percentage and megabytes, and follows the host while the release downloads', async () => {
    const payloads = [
      { autoUpdate: true, check: { available: false, currentVersion: '0.1.9', progress: { percent: 12.4, transferred: 48_000_000, total: 384_000_000 } } },
      { autoUpdate: true, check: { available: false, currentVersion: '0.1.9', progress: { percent: 50, transferred: 192_000_000, total: 384_000_000 } } },
    ]
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payloads[Math.min(calls++, payloads.length - 1)]), { status: 200 })))
    mount()
    expect(await screen.findByText('Downloading update 12% · 48 / 384 MB')).toBeTruthy()
    expect((screen.getByTestId('settings-updater-progress') as HTMLProgressElement).value).toBeCloseTo(12.4)
    expect(await screen.findByText('Downloading update 50% · 192 / 384 MB', {}, { timeout: 3000 })).toBeTruthy()
  })

  it('shows no progress when nothing downloads', async () => {
    serve({ autoUpdate: true, check: { available: false, currentVersion: '0.1.9', progress: null } })
    mount()
    await screen.findByTestId('settings-updater-version')
    expect(screen.queryByTestId('settings-updater-progress')).toBeNull()
  })
})
