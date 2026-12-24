import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { bundleRuntimeLibraries } from '../scripts/bundle-runtime-libraries.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function modules(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'desktop-bundle-spec-'))
  roots.push(root)
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), body)
  }
  return root
}

describe('runtime library bundling', () => {
  it('merges internal modules while every public entry keeps its exports and shared state', async () => {
    const root = modules({
      'lib/package.json': JSON.stringify({ name: 'lib', type: 'module', exports: {
        '.': { import: './index.js' }, './extra': './build/extra.js', './locales/*': './locales/*.js',
      } }),
      'lib/internal.js': 'export const registry = new Set()',
      'lib/index.js': "export { registry } from './internal.js'",
      'lib/build/extra.js': "import { registry } from '../internal.js'\nexport const add = value => registry.add(value)",
      'lib/locales/es.js': "export default 'es'",
    })
    await bundleRuntimeLibraries(root, ['lib'])
    expect(existsSync(join(root, 'lib/internal.js'))).toBe(false)
    const script = join(root, 'probe.mjs')
    mkdirSync(join(root, 'node_modules'), { recursive: true })
    cpSync(join(root, 'lib'), join(root, 'node_modules/lib'), { recursive: true })
    writeFileSync(script, `const a = await import('lib'); const b = await import('lib/extra'); b.add(1)
process.stdout.write(String(a.registry.size) + (await import('lib/locales/es')).default)`)
    expect(execFileSync(process.execPath, [script]).toString()).toBe('1es')
  })

  it('refuses a library whose entries would need two builds', async () => {
    const root = modules({
      'lib/package.json': JSON.stringify({ name: 'lib', type: 'module', exports: { '.': './index.js', './x': './x.mjs' } }),
      'lib/index.js': 'export const a = 1',
      'lib/x.mjs': 'export const b = 2',
    })
    await expect(bundleRuntimeLibraries(root, ['lib'])).rejects.toThrow('mixes .js and .mjs')
  })

  it('fails the build when a listed library exports no ES module', async () => {
    const root = modules({ 'lib/package.json': JSON.stringify({ name: 'lib', exports: './index.cjs' }) })
    await expect(bundleRuntimeLibraries(root, ['lib'])).rejects.toThrow('exports no ES module')
  })
})
