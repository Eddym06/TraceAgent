import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installerRunning, pendingInstallerPath, waitForInstaller } from '../src/pending-installer.ts'

let scratch: string
beforeEach(() => { scratch = mkdtempSync(join(tmpdir(), 'ta-pending-installer-')) })
afterEach(() => { rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })

describe('pending installer', () => {
  it('reads the updater cache directory of this installation', async () => {
    writeFileSync(join(scratch, 'app-update.yml'), "provider: github\r\nupdaterCacheDirName: '@scope-desktop-updater'\r\n")
    expect(await pendingInstallerPath(scratch, 'local')).toBe(join('local', '@scope-desktop-updater', 'pending', 'TraceAgent.exe'))
    expect(await pendingInstallerPath(scratch, undefined)).toBeUndefined()
    expect(await pendingInstallerPath(join(scratch, 'missing'), 'local')).toBeUndefined()
  })

  it('reports a missing or finished installer as not running', async () => {
    const installer = join(scratch, 'TraceAgent.exe')
    expect(await installerRunning(installer)).toBe(false)
    writeFileSync(installer, 'finished')
    expect(await installerRunning(installer)).toBe(false)
  })

  it.runIf(process.platform === 'win32')('reports an executing installer as running', async () => {
    mkdirSync(join(scratch, 'pending'))
    const installer = join(scratch, 'pending', 'TraceAgent.exe')
    copyFileSync(process.execPath, installer)
    const child = spawn(installer, ['-e', 'process.stdout.write("up");process.stdin.resume()'], { stdio: ['pipe', 'pipe', 'inherit'] })
    const exited = once(child, 'exit')
    try {
      await once(child.stdout, 'data')
      expect(await installerRunning(installer)).toBe(true)
    } finally {
      child.stdin.end()
      await exited
    }
    await expect.poll(() => installerRunning(installer)).toBe(false)
  })

  it('continues at once when nothing is being installed', async () => {
    const onWait = vi.fn()
    expect(await waitForInstaller({ running: async () => false, onWait, intervalMs: 1, timeoutMs: 5 })).toBe(false)
    expect(onWait).not.toHaveBeenCalled()
  })

  it('waits for the installer to end, and gives up at the time limit', async () => {
    const onWait = vi.fn()
    const running = vi.fn(async () => true).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await waitForInstaller({ running, onWait, intervalMs: 1, timeoutMs: 50 })).toBe(true)
    expect(onWait).toHaveBeenCalledOnce()
    expect(running).toHaveBeenCalledTimes(3)
    expect(await waitForInstaller({ running: async () => true, onWait, intervalMs: 1, timeoutMs: 3 })).toBe(false)
  })
})
