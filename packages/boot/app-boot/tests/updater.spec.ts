import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compareReleaseVersions,
  DEFAULT_UPDATER_ORIGIN,
  applyIncrementalUpdate,
  dismissReleaseNotes,
  ensureStartupAutoUpdate,
  findLocalUpdateFile,
  findRepoRoot,
  isNewerUpdateFile,
  isTraceAgentCheckout,
  newestUpdateFile,
  readInstalledVersion,
  readUpdaterPreferences,
  resolveChangedWorkspaces,
  resolveUpdaterOrigin,
  updateFileVersion,
  writeUpdaterPreferences,
} from '../src/updater.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', [
    '-c', 'user.name=updater-test',
    '-c', 'user.email=updater-test@example.invalid',
    '-c', 'commit.gpgsign=false',
    ...args,
  ], { cwd, encoding: 'utf8' }).trim()
}

/**
 * Build a bare `origin` whose `main` holds a release file and one newer commit, plus a clone
 * of it that sits one commit behind. Returns the clone, which stands for a local checkout.
 */
function makeCheckoutBehindOrigin(rootPackageName: string): string {
  const seed = makeTempDir('ta-updater-seed-')
  git(seed, 'init', '--quiet', '-b', 'main')
  writeFileSync(join(seed, 'package.json'), JSON.stringify({ name: rootPackageName, private: true }))
  writeFileSync(join(seed, 'pnpm-workspace.yaml'), 'packages: []\n')
  writeFileSync(join(seed, 'UPDATEv1.0.md'), '# v1.0')
  git(seed, 'add', '.')
  git(seed, 'commit', '--quiet', '-m', 'first')
  const origin = makeTempDir('ta-updater-origin-')
  git(origin, 'clone', '--quiet', '--bare', seed, '.')
  const checkout = makeTempDir('ta-updater-checkout-')
  git(checkout, 'clone', '--quiet', origin, '.')
  git(seed, 'mv', 'UPDATEv1.0.md', 'UPDATEv1.1.md')
  writeFileSync(join(seed, 'notes.txt'), 'newer work on origin')
  git(seed, 'add', '.')
  git(seed, 'commit', '--quiet', '-m', 'second')
  git(seed, 'push', '--quiet', origin, 'main')
  return checkout
}

const newerRelease = (async () => new Response(JSON.stringify({
  updateFile: 'UPDATEv1.1.md',
  updateVersion: '1.1',
  updateMarkdown: '# v1.1',
}), { status: 200 })) as unknown as typeof fetch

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

  it('treats only the TraceAgent monorepo as a checkout it may update', async () => {
    const other = makeCheckoutBehindOrigin('my-own-app')
    expect(isTraceAgentCheckout(other)).toBe(false)
    await expect(findRepoRoot(other)).resolves.toBeNull()

    const own = makeCheckoutBehindOrigin('@eddym06/traceagent-root')
    expect(isTraceAgentCheckout(own)).toBe(true)
    const found = await findRepoRoot(own)
    // `.native` expands Windows 8.3 names (RUNNER~1) the way git's own path does.
    expect(found === null ? null : realpathSync.native(found)).toBe(realpathSync.native(own))
  })

  it('searches from its own checkout, not the current directory, when no cwd is given', async () => {
    const root = await findRepoRoot()
    expect(root).not.toBeNull()
    expect(isTraceAgentCheckout(root ?? '')).toBe(true)
  })

  it('never pulls into another project that happens to be a pnpm workspace', async () => {
    const project = makeCheckoutBehindOrigin('my-own-app')
    git(project, 'switch', '--quiet', '-c', 'feature/my-work')
    const headBefore = git(project, 'rev-parse', 'HEAD')

    await applyIncrementalUpdate({
      cwd: project,
      env: { TA_HOME: makeTempDir('ta-updater-home-') },
      fetchFn: newerRelease,
    })

    expect(git(project, 'rev-parse', 'HEAD')).toBe(headBefore)
    expect(git(project, 'symbolic-ref', '--short', 'HEAD')).toBe('feature/my-work')
  })

  it('leaves a TraceAgent checkout alone when it is on another branch than main', async () => {
    const checkout = makeCheckoutBehindOrigin('@eddym06/traceagent-root')
    git(checkout, 'switch', '--quiet', '-c', 'fix/something')
    const headBefore = git(checkout, 'rev-parse', 'HEAD')

    const result = await applyIncrementalUpdate({
      cwd: checkout,
      env: { TA_HOME: makeTempDir('ta-updater-home-') },
      fetchFn: newerRelease,
    })

    expect(result.updated).toBe(false)
    expect(result.reason).toBe('not-on-main')
    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(headBefore)
  })

  it('fast-forwards a clean TraceAgent checkout on main', async () => {
    const checkout = makeCheckoutBehindOrigin('@eddym06/traceagent-root')

    const result = await applyIncrementalUpdate({
      cwd: checkout,
      env: { TA_HOME: makeTempDir('ta-updater-home-') },
      fetchFn: newerRelease,
    })

    expect(result.reason).toBe('updated')
    expect(result.releaseNotes?.file).toBe('UPDATEv1.1.md')
    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(git(checkout, 'rev-parse', 'origin/main'))
  })

  it('reads release versions from UPDATE filenames', () => {
    expect(updateFileVersion('UPDATEv0.1.10.md')).toBe('0.1.10')
    expect(updateFileVersion(' update0.2.md ')).toBe('0.2')
    expect(updateFileVersion('UPDATE.md')).toBeNull()
    expect(updateFileVersion('notes.md')).toBeNull()
  })

  it('orders release versions numerically, with prereleases before releases', () => {
    expect(compareReleaseVersions('0.1.10', '0.1.9')).toBeGreaterThan(0)
    expect(compareReleaseVersions('v0.1.9', '0.1.10')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0', '1.0.0')).toBe(0)
    expect(compareReleaseVersions('1.0.0', '1.0')).toBe(0)
    expect(compareReleaseVersions('1.0.0+build.7', '1.0.0')).toBe(0)
    expect(compareReleaseVersions('1.0.0-rc.1', '1.0.0')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0)
    expect(compareReleaseVersions('1.0.0-rc.2', '1.0.0-rc.10')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0.0-rc.1', '1.0.0-rc.1')).toBe(0)
    expect(compareReleaseVersions('1.0.0-rc', '1.0.0-rc.1')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0.0-rc.1', '1.0.0-rc')).toBeGreaterThan(0)
    expect(compareReleaseVersions('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0.0-beta', '1.0.0-1')).toBeGreaterThan(0)
    expect(compareReleaseVersions('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0)
    expect(compareReleaseVersions('1.0.0-beta', '1.0.0-alpha')).toBeGreaterThan(0)
    expect(compareReleaseVersions('latest', '1.0.0')).toBeNull()
    expect(compareReleaseVersions('1.0.0', '')).toBeNull()
  })

  it('picks the newest UPDATE file by version, not by text order', () => {
    expect(newestUpdateFile(['UPDATEv0.1.10.md', 'UPDATEv0.1.9.md'])).toBe('UPDATEv0.1.10.md')
    expect(newestUpdateFile(['UPDATEv0.1.9.md', 'UPDATE.md'])).toBe('UPDATEv0.1.9.md')
    expect(newestUpdateFile(['UPDATE.md', 'UPDATEv0.1.9.md'])).toBe('UPDATEv0.1.9.md')
    expect(newestUpdateFile(['UPDATElatest.md', 'UPDATEbeta.md'])).toBe('UPDATElatest.md')
    expect(newestUpdateFile(['UPDATEbeta.md', 'UPDATElatest.md'])).toBe('UPDATElatest.md')
    expect(newestUpdateFile(['UPDATE.md', 'UPDATE.md'])).toBe('UPDATE.md')
    expect(newestUpdateFile([])).toBeUndefined()

    const repoRoot = makeTempDir('ta-updater-order-')
    writeFileSync(join(repoRoot, 'UPDATEv0.1.9.md'), '# v0.1.9')
    writeFileSync(join(repoRoot, 'UPDATEv0.1.10.md'), '# v0.1.10')
    expect(findLocalUpdateFile(repoRoot)?.version).toBe('0.1.10')

    const plainRoot = makeTempDir('ta-updater-plain-')
    writeFileSync(join(plainRoot, 'UPDATE.md'), '# notes')
    expect(findLocalUpdateFile(plainRoot)?.version).toBe('')
    expect(findLocalUpdateFile(join(plainRoot, 'missing'))).toBeNull()
  })

  it('offers only a newer release file when both carry versions', () => {
    expect(isNewerUpdateFile('UPDATEv0.1.10.md', 'UPDATEv0.1.9.md')).toBe(true)
    expect(isNewerUpdateFile('UPDATEv0.1.9.md', 'UPDATEv0.1.10.md')).toBe(false)
    expect(isNewerUpdateFile('UPDATEv0.1.9.md', 'UPDATEv0.1.9.md')).toBe(false)
    expect(isNewerUpdateFile('UPDATEv0.1.9.md', null)).toBe(true)
    expect(isNewerUpdateFile('UPDATE.md', 'UPDATEv0.1.9.md')).toBe(true)
    expect(isNewerUpdateFile('UPDATE.md', 'UPDATE.md')).toBe(false)
  })

  it('does not offer an older remote release than the last one seen', async () => {
    const taHome = makeTempDir('ta-older-home-')
    const nonGitDir = makeTempDir('ta-older-nongit-')
    const { checkForTraceAgentUpdate } = await import('../src/updater.ts')
    const mockFetch = (async () => new Response(JSON.stringify({ updateFile: 'UPDATEv0.1.9.md' }), { status: 200 })) as unknown as typeof fetch
    writeUpdaterPreferences({ lastSeenUpdateFile: 'UPDATEv0.1.10.md' }, { TA_HOME: taHome })
    const result = await checkForTraceAgentUpdate({ cwd: nonGitDir, env: { TA_HOME: taHome }, fetchFn: mockFetch })
    expect(result.available).toBe(false)
  })
})
