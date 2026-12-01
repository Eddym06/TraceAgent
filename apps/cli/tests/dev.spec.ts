import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { editedSince, findRepoRoot, hasServerHalf, isServerSource, packageOfChange, parseDevArgs } from '../src/dev.ts'
import { prefersSpanish } from '../src/language.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function checkout(): string {
  const root = mkdtempSync(join(tmpdir(), 'ta-dev-'))
  dirs.push(root)
  mkdirSync(join(root, 'scripts'), { recursive: true })
  writeFileSync(join(root, 'scripts', 'dev-web.ts'), '')
  writeFileSync(join(root, 'tsconfig.client.json'), '{}')
  return root
}

describe('prefersSpanish', () => {
  it('follows TRACEAGENT_LANG first, then the locale variables, then the system locale', () => {
    expect(prefersSpanish({ TRACEAGENT_LANG: 'es' }, 'en-US')).toBe(true)
    expect(prefersSpanish({ TRACEAGENT_LANG: 'en', LANG: 'es_ES.UTF-8' }, 'es-MX')).toBe(false)
    expect(prefersSpanish({ LANG: 'es_DO.UTF-8' }, 'en-US')).toBe(true)
    expect(prefersSpanish({}, 'es-419')).toBe(true)
    expect(prefersSpanish({}, 'en-US')).toBe(false)
    expect(prefersSpanish({ LANG: '' }, 'zh-CN')).toBe(false)
  })
})

describe('parseDevArgs', () => {
  it('takes its own flags and leaves the rest for the web app', () => {
    expect(parseDevArgs(['--rebuild', '--port', '4000', '--no-open'])).toEqual({
      rebuild: true, skipBuild: false, webArgs: ['--port', '4000', '--no-open'],
    })
    expect(parseDevArgs(['--no-build'])).toEqual({ rebuild: false, skipBuild: true, webArgs: [] })
    expect(parseDevArgs([])).toEqual({ rebuild: false, skipBuild: false, webArgs: [] })
    expect(parseDevArgs(['--max-rss=512', '--port', '4000'])).toEqual({
      rebuild: false, skipBuild: false, maxRss: '--max-rss=512', webArgs: ['--port', '4000'],
    })
  })
})

describe('findRepoRoot', () => {
  it('finds the checkout from any directory inside it, and nothing outside one', () => {
    const root = checkout()
    mkdirSync(join(root, 'apps', 'cli', 'src'), { recursive: true })
    expect(findRepoRoot(join(root, 'apps', 'cli', 'src'))).toBe(root)
    const elsewhere = mkdtempSync(join(tmpdir(), 'ta-nodev-'))
    dirs.push(elsewhere)
    expect(findRepoRoot(elsewhere)).toBeUndefined()
  })
})

describe('editedSince', () => {
  it('counts a file written after the moment, once, and ignores one nobody wrote', () => {
    const root = checkout()
    const file = join(root, 'a.ts')
    writeFileSync(file, 'x')
    const old = new Date(Date.now() - 60_000)
    utimesSync(file, old, old)
    const seen = new Map<string, number>()
    const since = Date.now() - 1000
    expect(editedSince(file, since, seen)).toBe(false)
    writeFileSync(file, 'y')
    expect(editedSince(file, since, seen)).toBe(true)
    // The same save, reported again, is not a second rebuild.
    expect(editedSince(file, since, seen)).toBe(false)
    expect(editedSince(join(root, 'gone.ts'), since, seen)).toBe(false)
  })
})

describe('what an edit rebuilds', () => {
  it('names the package and the place inside it', () => {
    const root = checkout()
    expect(packageOfChange(root, join(root, 'packages', 'host', 'open-in-app', 'src', 'reveal.ts')))
      .toEqual({ dir: 'packages/host/open-in-app', inner: 'src/reveal.ts' })
    expect(packageOfChange(root, join(root, 'apps', 'cli', 'src', 'dev.ts'))).toBeUndefined()
    expect(packageOfChange(root, join(root, 'packages', 'host'))).toBeUndefined()
  })

  it('rebuilds for server sources only: not the browser half, tests, or build output', () => {
    expect(isServerSource('src/index.ts')).toBe(true)
    expect(isServerSource('src/deep/helper.ts')).toBe(true)
    expect(isServerSource('src/client/Row.tsx')).toBe(false)
    expect(isServerSource('tests/index.spec.ts')).toBe(false)
    expect(isServerSource('lib/index.js')).toBe(false)
    expect(isServerSource('src/styles.css')).toBe(false)
  })

  it('rebuilds a package only when its bundle is built for the server', () => {
    const root = checkout()
    mkdirSync(join(root, 'packages', 'host', 'server'), { recursive: true })
    mkdirSync(join(root, 'packages', 'client', 'browser'), { recursive: true })
    writeFileSync(join(root, 'packages', 'host', 'server', 'tsdown.config.ts'), 'export default []\n')
    writeFileSync(join(root, 'packages', 'client', 'browser', 'tsdown.config.ts'), "import base from '../../../tsdown.client.ts'\n")
    expect(hasServerHalf(root, 'packages/host/server')).toBe(true)
    expect(hasServerHalf(root, 'packages/client/browser')).toBe(false)
    expect(hasServerHalf(root, 'packages/host/missing')).toBe(false)
  })
})
