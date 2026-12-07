import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_UPDATER_ORIGIN,
  ensureStartupAutoUpdate,
  readUpdaterPreferences,
  resolveChangedWorkspaces,
  resolveUpdaterOrigin,
  writeUpdaterPreferences,
} from '../src/updater.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('app-boot updater', () => {
  it('defaults autoUpdate to true and persists preferences under TA_HOME', () => {
    const taHome = makeTempDir('ta-updater-home-')
    expect(readUpdaterPreferences({ TA_HOME: taHome })).toEqual({ autoUpdate: true })

    writeUpdaterPreferences({ autoUpdate: false }, { TA_HOME: taHome })
    expect(readUpdaterPreferences({ TA_HOME: taHome })).toEqual({ autoUpdate: false })

    writeUpdaterPreferences({ autoUpdate: true }, { TA_HOME: taHome })
    expect(readUpdaterPreferences({ TA_HOME: taHome })).toEqual({ autoUpdate: true })
  })

  it('resolves updater origin with TA_UPDATER_URL override and default fallback', () => {
    expect(resolveUpdaterOrigin({})).toBe(DEFAULT_UPDATER_ORIGIN)
    expect(resolveUpdaterOrigin({ TA_UPDATER_URL: 'https://custom.example.com///' })).toBe(
      'https://custom.example.com',
    )
  })

  it('maps only modified workspace packages and affected bundles', () => {
    const repoRoot = makeTempDir('ta-updater-repo-')
    const cliPkgDir = join(repoRoot, 'packages', 'boot', 'app-boot')
    const utilPkgDir = join(repoRoot, 'packages', 'util', 'brand')
    const docPkgDir = join(repoRoot, 'packages', 'util', 'no-build')
    mkdirSync(cliPkgDir, { recursive: true })
    mkdirSync(utilPkgDir, { recursive: true })
    mkdirSync(docPkgDir, { recursive: true })

    writeFileSync(
      join(cliPkgDir, 'package.json'),
      JSON.stringify({ name: '@eddym06/traceagent-app-boot', scripts: { build: 'tsdown' } }),
    )
    writeFileSync(
      join(utilPkgDir, 'package.json'),
      JSON.stringify({ name: '@eddym06/traceagent-brand', scripts: { build: 'tsdown' } }),
    )
    writeFileSync(
      join(docPkgDir, 'package.json'),
      JSON.stringify({ name: '@eddym06/traceagent-no-build' }),
    )

    const plan = resolveChangedWorkspaces(
      [
        'packages/boot/app-boot/src/updater.ts',
        'packages/util/no-build/README.md',
        'packages/client/ui-settings-general/src/client/index.ts',
      ],
      repoRoot,
    )

    expect(plan).toEqual({
      changedPackages: ['@eddym06/traceagent-app-boot'],
      needsWebBuild: true,
      needsDesktopBuild: false,
      needsInstall: false,
    })

    const desktopPlan = resolveChangedWorkspaces(
      ['apps/desktop/src/update-coordinator.ts', 'pnpm-lock.yaml'],
      repoRoot,
    )
    expect(desktopPlan).toEqual({
      changedPackages: [],
      needsWebBuild: false,
      needsDesktopBuild: true,
      needsInstall: true,
    })
  })

  it('skips startup auto-update in test or TA_SKIP_AUTO_UPDATE environments', async () => {
    await expect(ensureStartupAutoUpdate({ env: { TA_SKIP_AUTO_UPDATE: '1' } })).resolves.toBeNull()
    await expect(ensureStartupAutoUpdate({ env: { NODE_ENV: 'test' } })).resolves.toBeNull()
    await expect(ensureStartupAutoUpdate({ env: { VITEST: 'true' } })).resolves.toBeNull()
  })
})
