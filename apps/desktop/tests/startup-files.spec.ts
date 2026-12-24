import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, toNamespacedPath } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startupFileList } from '../scripts/startup-files.ts'
import { readStartupFiles, STARTUP_FILES } from '../src/startup-files.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function runtime(files: Record<string, string>): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'desktop-startup-files-')))
  roots.push(root)
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), body)
  }
  return root
}

describe('desktop startup files', () => {
  it('lists opened files with their manifests, native siblings, and first-page assets', () => {
    const dist = 'node_modules/@eddym06/traceagent-web-frontend/dist'
    const root = runtime({
      'package.json': '{}',
      'node_modules/lib/package.json': '{}',
      'node_modules/lib/build/index.js': '',
      'node_modules/lib/build/unused.js': '',
      'node_modules/native/addon.node': '',
      'node_modules/native/dependency.dll': '',
      [`${dist}/index.html`]: '<script src="./assets/app.js"></script><a href="https://example.com/x">x</a>',
      [`${dist}/assets/app.js`]: '',
      [`${dist}/assets/lazy.js`]: '',
    })
    const outside = runtime({ 'settings.yaml': '' })
    expect(startupFileList(root, [
      join(root, 'node_modules/lib/build/index.js'),
      toNamespacedPath(join(root, 'node_modules/native/addon.node')),
      join(root, 'node_modules/missing.js'),
      join(outside, 'settings.yaml'),
    ])).toEqual([
      `${dist}/assets/app.js`,
      `${dist}/index.html`,
      'node_modules/lib/build/index.js',
      'node_modules/lib/package.json',
      'node_modules/native/addon.node',
      'node_modules/native/dependency.dll',
      'package.json',
    ])
  })

  it('reads the listed files and tolerates one that is gone', async () => {
    const root = runtime({ 'a.js': 'a', 'b.js': 'b', [STARTUP_FILES]: '["a.js","b.js","gone.js"]' })
    const configured = process.env.UV_THREADPOOL_SIZE
    await expect(readStartupFiles(root)).resolves.toBe(2)
    expect(process.env.UV_THREADPOOL_SIZE).toBe(configured)
  })

  it('reads nothing without a list or with one that leaves the runtime', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(readStartupFiles(runtime({}))).resolves.toBe(0)
    await expect(readStartupFiles(runtime({ [STARTUP_FILES]: '["../outside.js"]' }))).resolves.toBe(0)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
