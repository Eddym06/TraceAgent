import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The workspace test runner resolves workspace package names from anywhere, so the "host does not install the skill
// package" case cannot be built from a directory layout; the flag below makes the host's resolver fail instead.
const resolver = vi.hoisted(() => ({ failResolution: false }))
vi.mock('node:module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:module')>()
  return Object.assign({}, actual, {
    createRequire: (anchor: string | URL) => {
      if (resolver.failResolution) {
        return Object.assign(() => undefined, {
          resolve: () => { throw Object.assign(new Error('Cannot find module'), { code: 'MODULE_NOT_FOUND' }) },
        })
      }
      return actual.createRequire(anchor)
    },
  })
})

const { exposeBundledSkills } = await import('../src/index.ts')

const SKILL_PACKAGE = '@eddym06/traceagent-skill-filesystem'
const tempRoots: string[] = []
afterAll(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  resolver.failResolution = false
})

/** A host install whose `node_modules` holds a skill-filesystem package, with or without `bundled-skills`. */
function hostInstall(withBundledSkills: boolean): { anchor: string; bundledDir: string } {
  // Node resolves packages to real paths, and the macOS temp folder is a symlink.
  const host = realpathSync(mkdtempSync(join(tmpdir(), 'ta-bundled-skills-')))
  tempRoots.push(host)
  const packageDir = join(host, 'node_modules', ...SKILL_PACKAGE.split('/'))
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: SKILL_PACKAGE, version: '0.0.0' }))
  if (withBundledSkills) mkdirSync(join(packageDir, 'bundled-skills'))
  const anchor = join(host, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'host', version: '0.0.0' }))
  return { anchor, bundledDir: join(packageDir, 'bundled-skills') }
}

function withEnv(values: Record<string, string | undefined>, run: () => void): void {
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
  try {
    run()
  } finally {
    vi.unstubAllEnvs()
  }
}

describe('exposeBundledSkills', () => {
  it('exports the bundled-skills directory of the skill package the host installs', () => {
    const { anchor, bundledDir } = hostInstall(true)
    withEnv({ TA_BUNDLED_SKILL_DIR: undefined, TA_SNAPSHOT: undefined }, () => {
      expect(exposeBundledSkills(anchor)).toBe(bundledDir)
      expect(process.env['TA_BUNDLED_SKILL_DIR']).toBe(bundledDir)
    })
  })

  it('keeps an explicitly chosen directory', () => {
    const { anchor } = hostInstall(true)
    withEnv({ TA_BUNDLED_SKILL_DIR: '/explicit/skills', TA_SNAPSHOT: undefined }, () => {
      expect(exposeBundledSkills(anchor)).toBeUndefined()
      expect(process.env['TA_BUNDLED_SKILL_DIR']).toBe('/explicit/skills')
    })
  })

  it.each(['replay', 'refresh'])('exports nothing in snapshot %s so recorded catalogs stay unchanged', (mode) => {
    const { anchor } = hostInstall(true)
    withEnv({ TA_BUNDLED_SKILL_DIR: undefined, TA_SNAPSHOT: mode }, () => {
      expect(exposeBundledSkills(anchor)).toBeUndefined()
      expect(process.env['TA_BUNDLED_SKILL_DIR']).toBeUndefined()
    })
  })

  it('exports nothing when the host does not install the skill package', () => {
    const { anchor } = hostInstall(true)
    resolver.failResolution = true
    withEnv({ TA_BUNDLED_SKILL_DIR: undefined, TA_SNAPSHOT: undefined }, () => {
      expect(exposeBundledSkills(anchor)).toBeUndefined()
      expect(process.env['TA_BUNDLED_SKILL_DIR']).toBeUndefined()
    })
  })

  it('exports nothing when the installed package ships no bundled-skills directory', () => {
    const { anchor } = hostInstall(false)
    withEnv({ TA_BUNDLED_SKILL_DIR: undefined, TA_SNAPSHOT: undefined }, () => {
      expect(exposeBundledSkills(anchor)).toBeUndefined()
      expect(process.env['TA_BUNDLED_SKILL_DIR']).toBeUndefined()
    })
  })
})
