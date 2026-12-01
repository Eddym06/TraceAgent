import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DSH_HOME_DISPLAY,
  DSH_HOME_DIR_NAME,
  canonicalizeWatchPath,
  defaultTaHome,
  taCachePath,
  taHomeDisplay,
  taHomePath,
  expandHomePath,
  resolveTaHome,
} from '@eddym06/traceagent-home-paths'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('dsh path helpers', () => {
  it('owns the shared default DSH home directory name', () => {
    expect(DSH_HOME_DIR_NAME).toBe('.ta')
    expect(DEFAULT_DSH_HOME_DISPLAY).toBe('~/.ta')
    expect(defaultTaHome()).toBe(join(homedir(), '.ta'))
  })

  it('expands tilde paths without changing non-tilde paths', () => {
    expect(expandHomePath('~')).toBe(homedir())
    expect(expandHomePath('~/.ta')).toBe(join(homedir(), '.ta'))
    expect(expandHomePath('~\\.ta')).toBe(join(homedir(), '.ta'))
    expect(expandHomePath('/tmp/.dsh')).toBe('/tmp/.dsh')
    expect(expandHomePath('~other/.dsh')).toBe('~other/.dsh')
  })

  it('resolves explicit path before DSH_HOME and the default', () => {
    const envHome = join(homedir(), 'env-dsh')

    expect(resolveTaHome('/tmp/explicit-dsh', { DSH_HOME: '~/env-dsh' })).toBe(resolve('/tmp/explicit-dsh'))
    expect(resolveTaHome(undefined, { DSH_HOME: '~/env-dsh' })).toBe(envHome)
    expect(resolveTaHome(undefined, {})).toBe(defaultTaHome())
  })

  it('treats an empty or whitespace-only DSH_HOME as unset', () => {
    expect(resolveTaHome(undefined, { DSH_HOME: '' })).toBe(defaultTaHome())
    expect(resolveTaHome(undefined, { DSH_HOME: '   ' })).toBe(defaultTaHome())
  })

  it('joins child segments onto the resolved DSH_HOME', () => {
    vi.stubEnv('DSH_HOME', '~/env-dsh')
    expect(taHomePath()).toBe(join(homedir(), 'env-dsh'))
    expect(taHomePath('storages', 'cache')).toBe(join(homedir(), 'env-dsh', 'storages', 'cache'))
  })

  it('labels a resolved home by whether it is the default root', () => {
    expect(taHomeDisplay(resolve(defaultTaHome()))).toBe('~/.ta')
    expect(taHomeDisplay('/some/other/root')).toBe('$DSH_HOME')
  })

  it.each([
    [undefined, join(homedir(), '.ta')],
    ['', join(homedir(), '.ta')],
    ['   ', join(homedir(), '.ta')],
    ['~/env-dsh', join(homedir(), 'env-dsh')],
    ['./relative-dsh', resolve('./relative-dsh')],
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
    vi.stubEnv('DSH_HOME', '~/env-dsh')
    try {
      expect(taCachePath({ taHome: '~/explicit-dsh' })).toBe(join(homedir(), 'explicit-dsh', 'cache'))
      expect(taCachePath({ taHome: './explicit-dsh' }, 'attachments', 'request-images'))
        .toBe(resolve('./explicit-dsh/cache/attachments/request-images'))
      expect(taCachePath({}, 'attachments')).toBe(join(homedir(), 'env-dsh', 'cache', 'attachments'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('canonicalizes a watcher ancestor while preserving a missing suffix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-watch-path-'))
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

describe('TA_HOME', () => {
  it('wins over DSH_HOME, and blank values are ignored', () => {
    expect(resolveTaHome(undefined, { TA_HOME: '/data/ta', DSH_HOME: '/data/dsh' })).toBe(resolve('/data/ta'))
    expect(resolveTaHome(undefined, { TA_HOME: '  ', DSH_HOME: '/data/dsh' })).toBe(resolve('/data/dsh'))
  })
})
