import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { TsdownBundle } from 'tsdown'
import { writeClientBuildRecord } from './client-build-environment.ts'
import {
  DEFAULT_WATCH_MAX_RSS_MB,
  devWebBuildEnvironment,
  discoverLibraryDirs,
  discoverPluginDirs,
  startMemoryGuard,
  WATCH_MEMORY_RESTART_CODE,
  watchClientPlugins,
  watchMemoryLimitMb,
} from './dev-web.ts'

it('samples one local environment at startup without validating watcher outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-dev-web-environment-'))
  try {
    await mkdir(join(root, 'apps/web/dist'), { recursive: true })
    await mkdir(join(root, 'packages/client/example/lib'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    await writeFile(join(root, 'apps/web/dist/index.html'), '<main></main>')
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = {}\n')
    writeClientBuildRecord(root, {
      TA_CLIENT_BUILD_PROFILE: 'official',
      TA_CLIENT_COMMIT_HASH: 'fffffff',
      TA_CLIENT_TITLE: 'TraceAgent',
      TA_CLIENT_VERSION: '1.2.2',
    })
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = { changed: true }\n')

    expect(devWebBuildEnvironment(root, {
      PATH: '/bin',
      TA_BUILD_CLIENT_PROFILE: 'official',
      TA_CLIENT_COMMIT_HASH: 'abc1234',
      TA_CLIENT_EXTRA: 'launch-value',
    })).toEqual({
      PATH: '/bin',
      TA_CLIENT_COMMIT_HASH: 'abc1234',
      TA_CLIENT_EXTRA: 'launch-value',
      TA_CLIENT_VERSION: '1.2.3',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers ta.client packages with sibling roles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-dev-web-discovery-'))
  try {
    const current = join(root, 'packages', 'client', 'current')
    await mkdir(current, { recursive: true })
    await writeFile(join(current, 'package.json'), JSON.stringify({
      ta: {
        bundle: { patch: './cordis.patch.yml' },
        client: { platform: 'web' },
        profile: { bundles: [] },
      },
    }))

    expect(discoverPluginDirs(root)).toEqual(['packages/client/current'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers client-preset packages the shell links, excluding loader-delivered and test infrastructure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-dev-web-library-'))
  try {
    const write = async (dir: string, manifest: unknown, config: string): Promise<void> => {
      await mkdir(join(root, dir), { recursive: true })
      await writeFile(join(root, dir, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(root, dir, 'tsdown.config.ts'), config)
    }
    const clientPreset = "import { clientLibrary } from '../tsdown.client.ts'\nexport default clientLibrary('x', [])\n"

    // Linked by the compile shell: client preset, no loader-delivered half.
    await write('packages/client/linked', {}, clientPreset)
    // Loader-delivered: discoverPluginDirs owns it, so it must not appear twice.
    await write('packages/client/delivered', { ta: { client: { platform: 'web' } } }, clientPreset)
    // Test infrastructure builds through the preset but never enters the shell graph.
    await write('packages/test-support/harness', {}, clientPreset)
    // Host package with its own config: not a client-face build at all.
    await write('packages/host/server', {}, "import { defineConfig } from 'tsdown'\nexport default defineConfig({})\n")

    expect(discoverLibraryDirs(root)).toEqual(['packages/client/linked'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rebuilds a client-plugin bundle after its source changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ta-dev-web-watch-'))
  let bundles: TsdownBundle[] = []
  try {
    await symlink(join(import.meta.dirname, '..', 'node_modules'), join(root, 'node_modules'), 'dir')
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@ta-test/dev-web-watch', private: true, type: 'module' }))
    await writeFile(join(root, 'tsdown.config.ts'), `
import { defineConfig } from 'tsdown'
export default defineConfig({
  entry: { client: 'src.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', dts: false, clean: false,
  outputOptions: { entryFileNames: 'client.js' },
})
`)
    const sourcePath = join(root, 'src.ts')
    const bundlePath = join(root, 'lib/client.js')
    await writeFile(sourcePath, 'export const version = "watch-v1"\n')
    bundles = await watchClientPlugins(root, ['.'], 50)
    expect(await readFile(bundlePath, 'utf8')).toContain('watch-v1')

    await new Promise(resolve => setTimeout(resolve, 1_000))
    await writeFile(sourcePath, `export const version = "watch-v2-${'x'.repeat(100)}"\n`)
    await expect.poll(async () => (await readFile(bundlePath, 'utf8')).includes('watch-v2-'), {
      timeout: 10_000,
    }).toBe(true)
  } finally {
    for (const bundle of bundles) await bundle[Symbol.asyncDispose]()
    await rm(root, { recursive: true, force: true })
  }
}, 20_000)

it('resolves the watcher memory ceiling from the flag, the environment, and the default', () => {
  expect(watchMemoryLimitMb({}, 512)).toBe(512)
  expect(watchMemoryLimitMb({ TA_DEV_MAX_RSS_MB: '1024' })).toBe(1024)
  expect(watchMemoryLimitMb({ TA_DEV_MAX_RSS_MB: 'nope' })).toBe(DEFAULT_WATCH_MAX_RSS_MB)
  expect(watchMemoryLimitMb({})).toBe(DEFAULT_WATCH_MAX_RSS_MB)
})

it('stops the watcher only when memory grows past the limit from where the first build left it', () => {
  vi.useFakeTimers()
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const mb = 1024 * 1024
  let rss = 2_000 * mb
  const stop = vi.fn()
  const timer = startMemoryGuard(1_000, () => rss, stop)
  try {
    rss = 2_900 * mb
    vi.advanceTimersByTime(5_000)
    expect(stop).not.toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()

    rss = 3_000 * mb
    vi.advanceTimersByTime(5_000)
    expect(stop).toHaveBeenCalledOnce()
    expect(exit).toHaveBeenCalledWith(WATCH_MEMORY_RESTART_CODE)
  } finally {
    clearInterval(timer)
    exit.mockRestore()
    error.mockRestore()
    vi.useRealTimers()
  }
})
