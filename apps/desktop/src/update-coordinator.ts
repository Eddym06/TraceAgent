/** One Electron release stream for the version-bound shell and bundled ta runtime. */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import electronUpdater, { type AppUpdater } from 'electron-updater'
import type { DesktopUpdateProgress, DesktopUpdateState } from './ipc.ts'
const { autoUpdater } = electronUpdater

/**
 * Checks, downloads, and installs one complete Desktop release. With automatic updates on, a release
 * downloads while the application keeps running and installs when the person restarts or quits.
 */
export class DesktopUpdateCoordinator {
  private availableVersion: string | undefined
  private downloadedVersion: string | undefined
  private downloadOperation: { version: string; done: Promise<void> } | undefined
  private checkOperation: Promise<DesktopUpdateState> | undefined
  private installOperation: Promise<DesktopUpdateState> | undefined
  private lastProgress: { percent: number; at: number } | undefined

  /**
   * @param publish - state sink for every desktop window.
   * @param beforeRestart - stop application-owned processes before replacement.
   * @param updater - Electron artifact updater; replaceable for tests.
   * @param enabled - whether this packaged process carries updater configuration.
   * @param autoUpdate - whether to download a found release without being asked.
   */
  constructor(
    private readonly publish: (state: DesktopUpdateState) => DesktopUpdateState,
    private readonly beforeRestart: () => Promise<void> = async () => {},
    private readonly updater: AppUpdater = autoUpdater,
    private readonly enabled: () => boolean = () => (
      app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))
    ),
    private readonly autoUpdate: () => boolean = () => false,
  ) {
    this.updater.autoDownload = false
    // Only a release this coordinator downloaded can be installed on quit.
    this.updater.autoInstallOnAppQuit = true
    this.updater.on('download-progress', (progress: DesktopUpdateProgress) => { this.publishProgress(progress) })
  }

  /** Publish download progress at most every 250 ms, and on every whole percent that changes. */
  private publishProgress(progress: DesktopUpdateProgress): void {
    const version = this.downloadOperation?.version
    if (version === undefined) return
    const now = Date.now()
    const percent = Math.floor(progress.percent)
    if (this.lastProgress !== undefined && percent === this.lastProgress.percent && now - this.lastProgress.at < 250) return
    this.lastProgress = { percent, at: now }
    this.publish({
      phase: this.installOperation === undefined ? 'available' : 'installing',
      version,
      progress: {
        percent: progress.percent,
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      },
    })
  }

  /** Version that is downloaded and installs on the next restart or quit, if any. */
  get readyVersion(): string | undefined {
    return this.downloadedVersion
  }

  /** Whether a release is downloading now; a restart would have to wait for it. */
  get downloading(): boolean {
    return this.downloadOperation !== undefined
  }

  /** Check the configured Desktop release stream and retain an available version. */
  async check(): Promise<DesktopUpdateState> {
    if (this.installOperation !== undefined) return this.installOperation
    if (this.checkOperation !== undefined) return this.checkOperation
    this.checkOperation = this.doCheck().finally(() => { this.checkOperation = undefined })
    return this.checkOperation
  }

  /** Wait for an in-flight check, download its release if needed, then restart into it. */
  async install(): Promise<DesktopUpdateState> {
    if (this.installOperation !== undefined) return this.installOperation
    this.installOperation = (async () => {
      await this.checkOperation
      return this.doInstall()
    })().finally(() => { this.installOperation = undefined })
    return this.installOperation
  }

  private async doCheck(): Promise<DesktopUpdateState> {
    // A downloaded release stays offered while a later check runs or fails.
    if (this.downloadedVersion === undefined) this.publish({ phase: 'checking' })
    try {
      if (!this.enabled()) {
        this.availableVersion = undefined
        return this.publish({ phase: 'idle' })
      }
      const result = await this.updater.checkForUpdates()
      const version = result?.isUpdateAvailable === true ? result.updateInfo.version : undefined
      this.availableVersion = version
      if (version === undefined) {
        this.downloadedVersion = undefined
        return this.publish({ phase: 'idle' })
      }
      if (version === this.downloadedVersion) return this.publish({ phase: 'ready', version })
      this.downloadedVersion = undefined
      const availableState = this.publish({ phase: 'available', version })
      if (this.autoUpdate()) {
        // In the background: a failure leaves the release offered, and a restart tries again.
        void this.download(version).then(() => {
          this.publish({ phase: 'ready', version })
        }).catch((error: unknown) => {
          console.error(error)
          this.publish({ phase: 'available', version })
        })
      }
      return availableState
    } catch (error) {
      if (this.downloadedVersion !== undefined) return this.publish({ phase: 'ready', version: this.downloadedVersion })
      this.availableVersion = undefined
      return this.publish({
        phase: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /** Download one release once, shared by the background download and an install waiting for it. */
  private download(version: string): Promise<void> {
    if (this.downloadOperation?.version === version) return this.downloadOperation.done
    this.lastProgress = undefined
    const done = (async () => {
      await this.updater.downloadUpdate()
      this.downloadedVersion = version
    })().finally(() => {
      if (this.downloadOperation?.version === version) this.downloadOperation = undefined
    })
    this.downloadOperation = { version, done }
    return done
  }

  private async doInstall(): Promise<DesktopUpdateState> {
    const version = this.availableVersion
    if (version === undefined) {
      throw new Error('desktop update: no verified update is available')
    }
    try {
      if (version !== this.downloadedVersion) {
        this.publish({ phase: 'installing', version })
        await this.download(version)
      }
      const ready = this.publish({ phase: 'ready', version })
      await this.beforeRestart()
      // Silent install into the same directory, then start the application again.
      this.updater.quitAndInstall(true, true)
      return ready
    } catch (error) {
      return this.publish({
        phase: 'error',
        version,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
