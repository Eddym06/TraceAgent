import { describe, expect, it, vi } from 'vitest'
import type { AppUpdater } from 'electron-updater'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import { parseDesktopRelease } from '../src/release.ts'
import type { DesktopUpdateState } from '../src/ipc.ts'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('electron-updater', () => ({
  default: { autoUpdater: { autoDownload: true, autoInstallOnAppQuit: true } },
}))

const { DesktopUpdateCoordinator } = await import('../src/update-coordinator.ts')

describe('desktop release metadata', () => {
  it('accepts one exact release identity for Electron and ta', () => {
    expect(parseDesktopRelease({
      schemaVersion: 1,
      version: '1.2.3',
      hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
      nodeVersion: '24.17.0',
      pnpmVersion: '11.7.0',
    })).toEqual({
      schemaVersion: 1,
      version: '1.2.3',
      hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
      nodeVersion: '24.17.0',
      pnpmVersion: '11.7.0',
    })
  })

  it('rejects invalid versions and unsupported host protocols', () => {
    const base = {
      schemaVersion: 1,
      version: '1.2.3',
      hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
      nodeVersion: '24.17.0',
      pnpmVersion: '11.7.0',
    }
    expect(() => parseDesktopRelease({ ...base, version: 'latest' })).toThrow(/invalid desktop release metadata/u)
    expect(() => parseDesktopRelease({ ...base, hostProtocolVersion: 999 })).toThrow(/invalid desktop release metadata/u)
  })
})

describe('desktop update coordinator', () => {
  it('installs one Electron release and restarts after download', async () => {
    const states: DesktopUpdateState[] = []
    const downloadUpdate = vi.fn(async () => [])
    const quitAndInstall = vi.fn()
    const beforeRestart = vi.fn(async () => {})
    const updater = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      checkForUpdates: vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: { version: '1.1.0' },
      })),
      downloadUpdate,
      on: vi.fn(),
      quitAndInstall,
    } as unknown as AppUpdater
    const coordinator = new DesktopUpdateCoordinator(
      (state) => {
        states.push(state)
        return state
      },
      beforeRestart,
      updater,
      () => true,
      () => false,
    )

    await expect(coordinator.check()).resolves.toEqual({ phase: 'available', version: '1.1.0' })
    await expect(coordinator.install()).resolves.toEqual({ phase: 'ready', version: '1.1.0' })
    expect(downloadUpdate).toHaveBeenCalledOnce()
    expect(beforeRestart).toHaveBeenCalledOnce()
    expect(quitAndInstall).toHaveBeenCalledWith(true, true)
    expect(states.map(state => state.phase)).toEqual(['checking', 'available', 'installing', 'ready'])
  })

  function updaterFor(versions: readonly string[], downloadUpdate = vi.fn(async () => [])) {
    let checks = 0
    const updater = {
      autoDownload: true,
      autoInstallOnAppQuit: false,
      checkForUpdates: vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: { version: versions[Math.min(checks++, versions.length - 1)] },
      })),
      downloadUpdate,
      on: vi.fn(),
      quitAndInstall: vi.fn(),
    }
    return { updater: updater as typeof updater & AppUpdater, downloadUpdate }
  }

  it('downloads in the background with automatic updates on and restarts only when asked', async () => {
    const states: DesktopUpdateState[] = []
    const { updater, downloadUpdate } = updaterFor(['1.1.0'])
    const beforeRestart = vi.fn(async () => {})
    const coordinator = new DesktopUpdateCoordinator(
      (state) => { states.push(state); return state }, beforeRestart, updater, () => true, () => true,
    )
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(true)

    await coordinator.check()
    await vi.waitFor(() => { expect(coordinator.readyVersion).toBe('1.1.0') })
    await vi.waitFor(() => { expect(states.at(-1)).toEqual({ phase: 'ready', version: '1.1.0' }) })
    expect(beforeRestart).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    // A later check keeps offering it without showing a check or downloading again.
    states.length = 0
    await coordinator.check()
    expect(states.map(state => state.phase)).toEqual(['ready'])

    await coordinator.install()
    expect(downloadUpdate).toHaveBeenCalledOnce()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('shares a download in progress with a restart asked for meanwhile', async () => {
    const downloaded = Promise.withResolvers<never[]>()
    const downloadUpdate = vi.fn(() => downloaded.promise)
    const { updater } = updaterFor(['1.1.0'], downloadUpdate)
    const coordinator = new DesktopUpdateCoordinator(state => state, async () => {}, updater, () => true, () => true)

    await coordinator.check()
    expect(coordinator.downloading).toBe(true)
    const installing = coordinator.install()
    downloaded.resolve([])

    await expect(installing).resolves.toEqual({ phase: 'ready', version: '1.1.0' })
    expect(coordinator.downloading).toBe(false)
    expect(downloadUpdate).toHaveBeenCalledOnce()
  })

  it('keeps the release offered when the background download fails and retries on restart', async () => {
    const states: DesktopUpdateState[] = []
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const downloadUpdate = vi.fn(async () => []).mockRejectedValueOnce(new Error('offline'))
    const { updater } = updaterFor(['1.1.0'], downloadUpdate)
    const coordinator = new DesktopUpdateCoordinator(
      (state) => { states.push(state); return state }, async () => {}, updater, () => true, () => true,
    )

    await coordinator.check()
    await vi.waitFor(() => { expect(error).toHaveBeenCalled() })
    expect(states.at(-1)).toEqual({ phase: 'available', version: '1.1.0' })
    expect(coordinator.readyVersion).toBeUndefined()

    await coordinator.install()
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true)
    error.mockRestore()
  })

  it('downloads the newer release when one replaces the downloaded one', async () => {
    const { updater, downloadUpdate } = updaterFor(['1.1.0', '1.2.0'])
    const coordinator = new DesktopUpdateCoordinator(state => state, async () => {}, updater, () => true, () => true)

    await coordinator.check()
    await vi.waitFor(() => { expect(coordinator.readyVersion).toBe('1.1.0') })
    await coordinator.check()
    await vi.waitFor(() => { expect(coordinator.readyVersion).toBe('1.2.0') })
    expect(downloadUpdate).toHaveBeenCalledTimes(2)
  })

  it('queues install behind an in-flight check instead of returning the check result', async () => {
    const checked = Promise.withResolvers<{
      isUpdateAvailable: true
      updateInfo: { version: string }
    }>()
    const downloadUpdate = vi.fn(async () => [])
    const updater = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      checkForUpdates: vi.fn(() => checked.promise),
      downloadUpdate,
      on: vi.fn(),
      quitAndInstall: vi.fn(),
    } as unknown as AppUpdater
    const coordinator = new DesktopUpdateCoordinator(state => state, async () => {}, updater, () => true)

    const checking = coordinator.check()
    const installing = coordinator.install()
    expect(downloadUpdate).not.toHaveBeenCalled()
    checked.resolve({ isUpdateAvailable: true, updateInfo: { version: '1.2.0' } })

    await expect(checking).resolves.toEqual({ phase: 'available', version: '1.2.0' })
    await expect(installing).resolves.toEqual({ phase: 'ready', version: '1.2.0' })
    expect(downloadUpdate).toHaveBeenCalledOnce()
  })
  it('publishes download progress while the release downloads, at most once per whole percent', async () => {
    const states: DesktopUpdateState[] = []
    const downloaded = Promise.withResolvers<never[]>()
    let onProgress: (progress: unknown) => void = () => {}
    const { updater } = updaterFor(['1.1.0'], vi.fn(() => downloaded.promise))
    ;(updater.on as unknown as ReturnType<typeof vi.fn>).mockImplementation((event: string, listener: (progress: unknown) => void) => {
      if (event === 'download-progress') onProgress = listener
    })
    const coordinator = new DesktopUpdateCoordinator(
      (state) => { states.push(state); return state }, async () => {}, updater, () => true, () => true,
    )
    await coordinator.check()
    const progress = (percent: number) => ({ percent, transferred: percent * 1000, total: 100_000, bytesPerSecond: 5000 })

    onProgress(progress(10.2))
    onProgress(progress(10.7))
    expect(states.filter(state => state.progress !== undefined)).toEqual([
      { phase: 'available', version: '1.1.0', progress: progress(10.2) },
    ])

    const installing = coordinator.install()
    onProgress(progress(55))
    expect(states.at(-1)).toEqual({ phase: 'installing', version: '1.1.0', progress: progress(55) })
    downloaded.resolve([])
    await installing
    onProgress(progress(99))
    expect(states.at(-1)?.progress).toBeUndefined()
  })

})
