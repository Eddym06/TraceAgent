/** Detect a silent Windows update that is still replacing the application files. */

import { open, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Error codes Windows gives for a write to an executable that is running. */
const RUNNING_CODES: ReadonlySet<string> = new Set(['EBUSY', 'EPERM', 'EACCES'])

/**
 * Locate the installer that the updater runs for this installation.
 * @param resourcesPath - Electron resources directory, which holds `app-update.yml`.
 * @param localAppData - per-user local application data directory.
 * @returns the installer path, or undefined for a build without updater configuration.
 */
export async function pendingInstallerPath(resourcesPath: string, localAppData: string | undefined): Promise<string | undefined> {
  if (localAppData === undefined || localAppData === '') return undefined
  const configuration = await readFile(join(resourcesPath, 'app-update.yml'), 'utf8').catch(() => '')
  const directory = /^updaterCacheDirName:\s*(['"]?)([^'"\r\n]+)\1\s*$/mu.exec(configuration)?.[2]
  return directory === undefined ? undefined : join(localAppData, directory, 'pending', 'TraceAgent.exe')
}

/**
 * Whether the installer is running: Windows refuses to open a running executable for writing.
 * @param installer - installer path; a missing file means no update is being installed.
 * @returns true while the installer process holds its executable.
 */
export async function installerRunning(installer: string): Promise<boolean> {
  try {
    await (await open(installer, 'r+')).close()
    return false
  } catch (error) {
    return RUNNING_CODES.has((error as NodeJS.ErrnoException).code ?? '')
  }
}

/** Observations and timing for one wait; the caller owns what the window shows. */
export interface InstallerWait {
  /** Whether the installer is still running. */
  readonly running: () => Promise<boolean>
  /** Called once, before the first pause, when there is something to wait for. */
  readonly onWait: () => void
  /** Pause between two observations. */
  readonly intervalMs: number
  /** Longest total wait before the launch continues anyway. */
  readonly timeoutMs: number
}

/**
 * Wait until a running installer ends.
 * @param wait - observations and timing.
 * @returns true when an installer ran and ended, so this process started from replaced files.
 */
export async function waitForInstaller(wait: InstallerWait): Promise<boolean> {
  if (!await wait.running()) return false
  wait.onWait()
  for (let elapsed = 0; elapsed < wait.timeoutMs; elapsed += wait.intervalMs) {
    await new Promise<void>((resolve) => { setTimeout(resolve, wait.intervalMs) })
    if (!await wait.running()) return true
  }
  return false
}
