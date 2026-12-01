import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TA_HOME_DISPLAY,
  TA_HOME_DIR_NAME,
  canonicalizeWatchPath,
  defaultTaHome,
  taCachePath,
  taHomeDisplay,
  taHomePath,
  expandHomePath,
  resolveTaHome,
  resolveTaEnvironment,
} from '@eddym06/traceagent-home-paths'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('ta path helpers', () => {
  it('owns the shared default TA home directory name', () => {
    expect(TA_HOME_DIR_NAME).toBe('.ta')
    expect(DEFAULT_TA_HOME_DISPLAY).toBe('~/.ta')
    expect(defaultTaHome()).toBe(join(homedir(), '.ta'))
  })

  it('expands tilde paths without changing non-tilde paths', () => {
    expect(expandHomePath('~')).toBe(homedir())
    expect(expandHomePath('~/.ta')).toBe(join(homedir(), '.ta'))
    expect(expandHomePath('~\\.ta')).toBe(join(homedir(), '.ta'))
    expect(expandHomePath('/tmp/.ta')).toBe('/tmp/.ta')
    expect(expandHomePath('~other/.ta')).toBe('~other/.ta')
  })

  it('resolves explicit path before TA_HOME and the default', () => {
    const envHome = join(homedir(), 'env-ta')

    expect(resolveTaHome('/tmp/explicit-ta', { TA_HOME: '~/env-ta', DSH_HOME: '~/old-dsh' })).toBe(resolve('/tmp/explicit-ta'))
    expect(resolveTaHome(undefined, { DSH_HOME: '~/env-ta' })).toBe(envHome)
    expect(resolveTaHome(undefined, {})).toBe(defaultTaHome())
  })

  it('prefers TA_HOME over the legacy DSH_HOME alias', () => {
    expect(resolveTaHome(undefined, { TA_HOME: '~/new-ta', DSH_HOME: '~/old-dsh' }))
      .toBe(join(homedir(), 'new-ta'))
  })

  it('maps legacy DSH variables once and preserves preferred TA values', () => {
    const env = { DSH_TELEMETRY_DISABLED: '1', DSH_PERMISSION_MODE: 'ask', TA_PERMISSION_MODE: 'never' }
    resolveTaEnvironment(env)
    expect(env).toMatchObject({ TA_TELEMETRY_DISABLED: '1', TA_PERMISSION_MODE: 'never' })
  })

  it('treats an empty or whitespace-only DSH_HOME as unset', () => {
    expect(resolveTaHome(undefined, { DSH_HOME: '' })).toBe(defaultTaHome())
    expect(resolveTaHome(undefined, { DSH_HOME: '   ' })).toBe(defaultTaHome())
  })

  it('joins child segments onto the resolved TA_HOME', () => {
    vi.stubEnv('DSH_HOME', '~/env-ta')
    expect(taHomePath()).toBe(join(homedir(), 'env-ta'))
    expect(taHomePath('storages', 'cache')).toBe(join(homedir(), 'env-ta', 'storages', 'cache'))
  })

  it('labels a resolved home by whether it is the default root', () => {
    expect(taHomeDisplay(resolve(defaultTaHome()))).toBe('~/.ta')
    expect(taHomeDisplay('/some/other/root')).toBe('$TA_HOME')
  })

  it.each([
    [undefined, join(homedir(), '.ta')],
    ['', join(homedir(), '.ta')],
    ['   ', join(homedir(), '.ta')],
    ['~/env-ta', join(homedir(), 'env-ta')],
    ['./relative-ta', resolve('./relative-ta')],
  ] as const)('resolves cache paths with DSH_HOME=%j', (home, expectedHome) => {
    vi.stubEnv('DSH_HOME', home)
    try {
      expect(taCachePath()).toBe(join(expectedHome, 'cache'))
      expect(taCachePath('models', 'index.json')).toBe(join(expectedHome, 'cache', 'models', 'index.json'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('resolves configured cache homes before the environment', () => {
    vi.stubEnv('DSH_HOME', '~/env-ta')
    try {
      expect(taCachePath({ taHome: '~/explicit-ta' })).toBe(join(homedir(), 'explicit-ta', 'cache'))
      expect(taCachePath({ taHome: './explicit-ta' }, 'attachments', 'request-images'))
        .toBe(resolve('./explicit-ta/cache/attachments/request-images'))
      expect(taCachePath({}, 'attachments')).toBe(join(homedir(), 'env-ta', 'cache', 'attachments'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('canonicalizes a watcher ancestor while preserving a missing suffix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ta-watch-path-'))
    const target = join(root, 'target')
    const alias = join(root, 'alias')
    try {
      await mkdir(target)
      await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
      await expect(canonicalizeWatchPath(alias)).resolves.toBe(await realpath(target))
      await expect(canonicalizeWatchPath(join(alias, 'later', 'config.yml'))).resolves.toBe(
        join(await realpath(target), 'later', 'config.yml'),
      )
      const file = join(root, 'file')
      await writeFile(file, 'not a directory')
      await expect(canonicalizeWatchPath(join(file, 'child'))).rejects.toMatchObject({ code: 'ENOTDIR' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('legacy DSH_HOME', () => {
  it('is overridden by TA_HOME, and blank values are ignored', () => {
    expect(resolveTaHome(undefined, { TA_HOME: '/data/ta', DSH_HOME: '/data/old' })).toBe(resolve('/data/ta'))
    expect(resolveTaHome(undefined, { TA_HOME: '  ', DSH_HOME: '/data/old' })).toBe(resolve('/data/old'))
  })
})
