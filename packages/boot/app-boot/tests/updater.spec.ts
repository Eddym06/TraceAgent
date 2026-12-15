import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_UPDATER_ORIGIN,
  dismissReleaseNotes,
  ensureStartupAutoUpdate,
  findLocalUpdateFile,
  readInstalledVersion,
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
    expect(readUpdaterPreferences({ TA_HOME: taHome })).toEqual({
      autoUpdate: true,
      pendingReleaseNotes: null,
    })

    writeUpdaterPreferences({ autoUpdate: false }, { TA_HOME: taHome })
    expect(readUpdaterPreferences({ TA_HOME: taHome })).toEqual({
      autoUpdate: false,
      pendingReleaseNotes: null,
    })

    writeUpdaterPreferences({
      autoUpdate: true,
      pendingReleaseNotes: {
        file: 'UPDATEv1.0.md',
        version: '1.0',
        markdown: '# v1.0\n- Island UI',
        updatedAt: '2026-12-07T00:00:00.000Z',
      },
    }, { TA_HOME: taHome })
    expect(readUpdaterPreferences({ TA_HOME: taHome }).pendingReleaseNotes?.file).toBe('UPDATEv1.0.md')

    const dismissed = dismissReleaseNotes({ TA_HOME: taHome })
    expect(dismissed.pendingReleaseNotes).toBeNull()
    expect(dismissed.lastSeenUpdateFile).toBe('UPDATEv1.0.md')
  })

  it('parses UPDATE*.md release files from repository root', () => {
    const repoRoot = makeTempDir('ta-updater-md-')
    expect(findLocalUpdateFile(repoRoot)).toBeNull()

    writeFileSync(join(repoRoot, 'UPDATEv1.0.md'), '# Mejoras v1.0\n- Nueva isla')
    expect(findLocalUpdateFile(repoRoot)).toEqual({
      file: 'UPDATEv1.0.md',
      version: '1.0',
      markdown: '# Mejoras v1.0\n- Nueva isla',
    })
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

  it('reads the installed version from the checkout, and from this package when there is no checkout', () => {
    const repoRoot = makeTempDir('ta-version-root-')
    writeFileSync(join(repoRoot, 'package.json'), JSON.stringify({ version: '9.8.7' }))
    expect(readInstalledVersion(repoRoot)).toBe('9.8.7')

    const own = readInstalledVersion(null)
    expect(own).toMatch(/^\d+\.\d+\.\d+/)
    // A checkout without a readable version falls back to the package's own manifest.
    writeFileSync(join(repoRoot, 'package.json'), '{ not json')
    expect(readInstalledVersion(repoRoot)).toBe(own)
  })

  it('names the file version the way npm does: UPDATEv0.1.9.md is version 0.1.9', () => {
    const repoRoot = makeTempDir('ta-updater-name-')
    writeFileSync(join(repoRoot, 'UPDATEv0.1.9.md'), '# v0.1.9')
    expect(findLocalUpdateFile(repoRoot)?.version).toBe('0.1.9')
  })

  it('reports the installed version in every check, including a failed one', async () => {
    const taHome = makeTempDir('ta-version-home-')
    const nonGitDir = makeTempDir('ta-version-nongit-')
    const { checkForTraceAgentUpdate } = await import('../src/updater.ts')
    const ok = (async () => new Response(JSON.stringify({ updateFile: 'UPDATEv0.1.9.md' }), { status: 200 })) as unknown as typeof fetch
    const bad = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
    const options = { cwd: nonGitDir, env: { TA_HOME: taHome } }
    const good = await checkForTraceAgentUpdate({ ...options, fetchFn: ok })
    const failed = await checkForTraceAgentUpdate({ ...options, fetchFn: bad })
    expect(good.currentVersion).toBe(readInstalledVersion(null))
    expect(failed.currentVersion).toBe(readInstalledVersion(null))
    expect(failed.error).toContain('HTTP 500')
  })

  it('detects remote UPDATE*.md updates in packaged mode without a git repo', async () => {
    const taHome = makeTempDir('ta-packaged-home-')
    const nonGitDir = makeTempDir('ta-non-git-')
    const { checkForTraceAgentUpdate } = await import('../src/updater.ts')
    const mockFetch = (async () => new Response(JSON.stringify({
      updateFile: 'UPDATEv1.3.md',
      updateVersion: '1.3',
      updateMarkdown: '# v1.3',
    }), { status: 200 })) as unknown as typeof fetch

    const first = await checkForTraceAgentUpdate({
      cwd: nonGitDir,
      env: { TA_HOME: taHome },
      fetchFn: mockFetch,
    })
    expect(first.available).toBe(true)

    writeUpdaterPreferences({ lastSeenUpdateFile: 'UPDATEv1.3.md' }, { TA_HOME: taHome })
    const second = await checkForTraceAgentUpdate({
      cwd: nonGitDir,
      env: { TA_HOME: taHome },
      fetchFn: mockFetch,
    })
    expect(second.available).toBe(false)
  })
})
